import { constants } from 'node:crypto';
import { once } from 'node:events';
import type { ConnectionOptions } from 'node:tls';
import { connect, DEFAULT_CIPHERS } from 'node:tls';
import { inspect } from 'node:util';

import type { NestApplicationOptions } from '@nestjs/common';
import { Body, Controller, Get, Module, Post, Req } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import request from 'supertest';

import { InvalidTlsOptionError } from '../src/errors/invalid-tls-option.error.ts';
import { UnsupportedFeatureError } from '../src/errors/unsupported-feature.error.ts';
import type { BunAdapterOptions, BunHttpRequest, NestBunApplication } from '../src/index.ts';
import { BunAdapter } from '../src/index.ts';
import { TestCertificates } from '../src/testing/test-certificates.ts';

const largeSize = 20 * 2 ** 20;

@Controller()
class SeenController {
  @Get()
  public show(@Req() request: BunHttpRequest): object {
    const { protocol, secure, socket } = request;

    return { protocol, secure, encrypted: socket.encrypted };
  }

  @Post('slow')
  public async work(@Body() body: unknown): Promise<object> {
    await Bun.sleep(7000);

    return { body: body ?? null };
  }

  @Get('large')
  public sendLarge(): string {
    return 'x'.repeat(largeSize);
  }
}

@Module({ controllers: [SeenController] })
class SeenModule {}

const weakCipher = 'ECDHE-RSA-AES128-GCM-SHA256';
const strongCipher = 'ECDHE-RSA-AES256-GCM-SHA384';
const refused = 'refused';

type HttpsOptions = NonNullable<NestApplicationOptions['httpsOptions']>;

describe('HTTPS on BunAdapter', () => {
  let certificates: TestCertificates;
  let app: NestBunApplication | undefined;

  beforeAll(async () => {
    certificates = await TestCertificates.create();
  });

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  const listen = async (
    httpsOptions: HttpsOptions,
    options: BunAdapterOptions = {},
  ): Promise<string> => {
    const sut = await NestFactory.create<NestBunApplication>(SeenModule, new BunAdapter(options), {
      httpsOptions,
      logger: false,
      abortOnError: false,
    });

    app = sut;
    sut.useBodyParser('text');
    await sut.listen(0, '127.0.0.1');

    return sut.getUrl();
  };

  // The cipher of a connection that got an answer
  const shake = async (origin: string, options: ConnectionOptions = {}): Promise<string> => {
    const { promise, resolve } = Promise.withResolvers<string>();
    const { hostname, port } = new URL(origin);

    const socket = connect({
      host: hostname,
      port: Number(port),
      ca: certificates.ca,
      servername: 'localhost',
      ...options,
    });

    socket.write('GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n');

    socket.once('data', () => {
      resolve(socket.getCipher().name);
    });

    socket.once('error', () => {
      resolve(refused);
    });

    socket.once('close', () => {
      resolve(refused);
    });

    const cipher = await promise;

    socket.destroy();

    return cipher;
  };

  it('shows no private key in logs of the server, the adapter or a request', async () => {
    // Given
    const { key, cert } = certificates.server;
    const shown: string[] = [];

    const sut = await NestFactory.create<NestBunApplication>(SeenModule, new BunAdapter(), {
      httpsOptions: { key, cert },
      logger: false,
    });

    app = sut;

    sut.use((incoming: BunHttpRequest, _response: unknown, next: () => void) => {
      const seen = [incoming, incoming.socket, sut.getHttpServer(), sut.getHttpAdapter()];

      shown.push(...seen.map((value) => inspect(value, { depth: 20 })));
      shown.push(JSON.stringify(incoming.socket), JSON.stringify(sut.getHttpServer()));
      next();
    });

    await sut.listen(0, '127.0.0.1');

    // When
    await fetch(await sut.getUrl(), { tls: { ca: certificates.ca } });

    // Then
    expect(shown).toHaveLength(6);
    expect(shown.filter((text) => text.includes('PRIVATE KEY'))).toEqual([]);
  });

  it('ends the connections that somebody still watches when the application closes', async () => {
    // Given
    const note = jest.fn();
    const { key, cert } = certificates.server;

    const sut = await NestFactory.create<NestBunApplication>(SeenModule, new BunAdapter(), {
      httpsOptions: { key, cert },
      logger: false,
    });

    sut.use((incoming: BunHttpRequest, _response: unknown, next: () => void) => {
      incoming.socket.on('close', note);
      next();
    });

    await sut.listen(0, '127.0.0.1');
    await (await fetch(await sut.getUrl(), { tls: { ca: certificates.ca } })).text();

    // When
    await sut.close();

    // Then
    expect(note).toHaveBeenCalledTimes(1);
  });

  // Without the wait of the server the end is lost now and then only, and on Linux: a failure here
  // is real, though a run that passes proves little
  it('sends a large answer to its end to a slow client while the application closes', async () => {
    // Given
    const { port } = new URL(await listen(certificates.server));
    const client = connect({ port: Number(port), host: '127.0.0.1', ca: certificates.ca });
    let received = 0;

    client.on('error', () => undefined);
    client.write('GET /large HTTP/1.1\r\nHost: x\r\n\r\n');

    client.on('data', ({ length }) => {
      received += length;
      client.pause();
      setTimeout(() => client.resume(), length / 8000);
    });

    const isClosed = new Promise((resolve) => {
      client.once('close', resolve);
    });

    await Bun.sleep(300);

    // When
    await app?.close();
    app = undefined;
    await isClosed;

    // Then
    expect(received).toBeGreaterThan(largeSize);
  }, 20_000);

  // In real time, as only Bun knows when it cuts a connection
  it.each([
    ['application/json', { a: 1 }],
    ['text/plain', '{"a":1}'],
  ])(
    'waits for a handler that works longer than bodyTimeout with a body of %s',
    async (type, body) => {
      // Given
      const origin = await listen(certificates.server, { bodyTimeout: 1000 });

      // When: at once after the handshake
      const response = await fetch(`${origin}/slow`, {
        method: 'POST',
        headers: { 'content-type': type },
        body: '{"a":1}',
        tls: { ca: certificates.ca },
      });

      // Then
      expect(await response.json()).toEqual({ body });
    },
    20_000,
  );

  it('cuts a client that never sends the body a parser waits for', async () => {
    // Given
    const limits = { bodyTimeout: 1000, idleTimeout: 0 };
    const { port } = new URL(await listen(certificates.server, limits));
    const client = connect({ port: Number(port), host: '127.0.0.1', ca: certificates.ca });

    // When
    client.write(
      'POST /slow HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: 9\r\n\r\n{',
    );

    // Then
    await once(client.resume(), 'close');
    expect(client.bytesRead).toBe(0);
  }, 20_000);

  it('serves over TLS and tells the application', async () => {
    // Given
    const origin = await listen(certificates.server);

    // When
    const response = await fetch(origin, { tls: { ca: certificates.ca } });

    // Then
    expect(origin).toStartWith('https://');
    expect(await response.json()).toEqual({ protocol: 'https', secure: true, encrypted: true });
  });

  it('works with supertest', async () => {
    // Given
    await listen(certificates.server);

    // When
    const response = await request(app?.getHttpServer()).get('/').ca(certificates.ca);

    // Then
    expect(response.body).toMatchObject({ protocol: 'https' });
  });

  it('answers no plain HTTP', async () => {
    // Given
    const origin = await listen(certificates.server);

    // When
    const [result] = await Promise.allSettled([fetch(origin.replace('https', 'http'))]);

    // Then
    expect(result.status).toBe('rejected');
  });

  it('takes an encrypted key with its passphrase', async () => {
    // Given
    const { encryptedKey: key, server } = certificates;

    const origin = await listen({
      key,
      cert: server.cert,
      passphrase: TestCertificates.passphrase,
    });

    // When / Then
    expect(await shake(origin)).not.toBe(refused);
  });

  it('refuses clients without a certificate of the CA with requestCert', async () => {
    // Given
    const { ca, client, server, stranger } = certificates;
    const origin = await listen({ ...server, ca, requestCert: true });

    // When
    const answers = [
      await shake(origin),
      await shake(origin, stranger),
      await shake(origin, client),
    ];

    // Then
    expect(answers.map((answer) => answer === refused)).toEqual([true, true, false]);
  });

  it('refuses a client whose certificate is revoked', async () => {
    // Given
    const { ca, client, crl, server } = certificates;
    const origin = await listen({ ...server, ca, crl, requestCert: true });

    // When / Then
    expect(await shake(origin, client)).toBe(refused);
  });

  it('lets clients without a certificate in with rejectUnauthorized: false', async () => {
    // Given
    const { ca, server } = certificates;
    const origin = await listen({ ...server, ca, requestCert: true, rejectUnauthorized: false });

    // When / Then
    expect(await shake(origin)).not.toBe(refused);
  });

  it.each([
    ['maxVersion', { maxVersion: 'TLSv1.2' }],
    ['secureOptions', { secureOptions: constants.SSL_OP_NO_TLSv1_3 }],
    [
      'secureOptions with the highest flag',
      { secureOptions: (constants.SSL_OP_NO_TLSv1_3 | (2 ** 31)) >>> 0 },
    ],
  ])('keeps to %s', async (_name, options) => {
    // Given
    const origin = await listen({ ...certificates.server, ...options });

    // When / Then
    expect(await shake(origin, { minVersion: 'TLSv1.3' })).toBe(refused);
    expect(await shake(origin)).not.toBe(refused);
  });

  it('keeps to minVersion', async () => {
    // Given
    const options = { ...certificates.server, minVersion: 'TLSv1.3' };
    const origin = await listen(options);

    // When / Then
    expect(await shake(origin, { maxVersion: 'TLSv1.2' })).toBe(refused);
    expect(await shake(origin)).not.toBe(refused);
  });

  it.each([
    [{ honorCipherOrder: true }, weakCipher],
    [{}, weakCipher],
    [{ honorCipherOrder: false }, strongCipher],
  ])('with %j picks %s, as Node does', async (order, expected) => {
    // Given
    const ciphers = `${weakCipher}:${strongCipher}`;
    const origin = await listen({ ...certificates.server, ciphers, ...order });

    // When
    const cipher = await shake(origin, {
      maxVersion: 'TLSv1.2',
      ciphers: `${strongCipher}:${weakCipher}`,
    });

    // Then
    expect(cipher).toBe(expected);
  });

  it.each([
    ['no key and certificate', {}],
    ['no certificate', { key: 'x' }],
    ['no key', { cert: 'x' }],
    ['an empty key', { key: '', cert: 'x' }],
    ['an empty list', { key: [], cert: [] }],
    ['a key with a passphrase of its own', { key: [{ pem: 'x', passphrase: 'y' }], cert: 'x' }],
    ['a switch that is a text', { key: 'x', cert: 'x', requestCert: 'true' }],
    ['flags that are a text', { key: 'x', cert: 'x', secureOptions: 'SSL_OP_NO_TLSv1_2' }],
    ['flags that are no number', { key: 'x', cert: 'x', secureOptions: Number.NaN }],
    ['an empty list of authorities', { key: 'x', cert: 'x', ca: '' }],
    ['an empty list of revoked ones', { key: 'x', cert: 'x', crl: '' }],
    ['an empty version', { key: 'x', cert: 'x', minVersion: '' }],
    ['an empty highest version', { key: 'x', cert: 'x', maxVersion: '' }],
    ['a switch that is null', { key: 'x', cert: 'x', rejectUnauthorized: null }],
  ])('does not start with %s', async (_kind, options: object) => {
    await expect(listen(options)).rejects.toBeInstanceOf(InvalidTlsOptionError);
  });

  it.each(['pfx', 'SNICallback', 'NPNProtocols', 'requestCerts'])(
    'does not start with "%s", which Bun would ignore',
    async (name) => {
      const options = { ...certificates.server, [name]: 'x' };

      await expect(listen(options)).rejects.toBeInstanceOf(UnsupportedFeatureError);
    },
  );

  it.each([
    `TLS_AES_256_GCM_SHA384:${strongCipher}`,
    `${strongCipher};TLS_AES_256_GCM_SHA384`,
    `!TLS_AES_128_GCM_SHA256:${strongCipher}`,
  ])('does not start with the ciphers %s, as Bun chooses those of TLS 1.3', async (ciphers) => {
    const options = { ...certificates.server, ciphers };

    await expect(listen(options)).rejects.toBeInstanceOf(UnsupportedFeatureError);
  });

  // An empty text, as of a variable that is not set, means the default
  it.each([DEFAULT_CIPHERS, 'HIGH:!aNULL', 'TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384', ''])(
    'starts with the ciphers %p',
    async (ciphers) => {
      // Given
      const origin = await listen({ ...certificates.server, ciphers });

      // When / Then
      expect(await shake(origin)).not.toBe(refused);
      expect(await shake(origin, { maxVersion: 'TLSv1.2' })).not.toBe(refused);
    },
  );

  it('does not start with a key of another certificate, and tells nothing of it', async () => {
    // Given
    const { server, stranger } = certificates;

    // When
    const failure: unknown = await listen({ key: stranger.key, cert: server.cert }).catch(
      (error: unknown) => error,
    );

    // Then
    expect(failure).toBeInstanceOf(Error);
    expect(String(failure)).not.toContain('PRIVATE KEY');
  });
});
