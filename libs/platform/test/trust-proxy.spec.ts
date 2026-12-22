import { Controller, Get, Ip, Module, Req } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { InvalidAdapterOptionError } from '../src/errors/invalid-adapter-option.error.ts';
import { BunAdapter } from '../src/index.ts';
import type {
  BunAdapterOptions,
  BunHttpRequest,
  BunHttpResponse,
  NestBunApplication,
} from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';
import type { NextFunction } from '../src/types/route.ts';

@Controller()
class ClientController {
  @Get('client')
  public async tell(@Ip() ip: string, @Req() request: BunHttpRequest): Promise<object> {
    await Promise.resolve();

    const { ips, protocol, secure, hostname } = request;

    return { ip, ips, protocol, secure, hostname };
  }
}

@Module({ controllers: [ClientController] })
class ClientModule {}

const forwarded = {
  'x-forwarded-for': '198.51.100.9, 203.0.113.7,, 10.0.0.4',
  'x-forwarded-proto': 'https, http',
  'x-forwarded-host': 'shop.test:8443, inner.test',
};

const direct = {
  ip: Loopback.host,
  ips: [],
  protocol: 'http',
  secure: false,
  hostname: Loopback.host,
};

describe('trustProxy on BunAdapter', () => {
  let app: NestBunApplication;

  const listen = async (options: BunAdapterOptions): Promise<void> => {
    app = await NestFactory.create<NestBunApplication>(ClientModule, new BunAdapter(options), {
      logger: false,
    });
  };

  const ask = async (headers: Record<string, string>): Promise<unknown> => {
    if (app.getHttpServer().address() === null) await app.listen(0, Loopback.host);

    return (await fetch(`${await app.getUrl()}/client`, { headers })).json();
  };

  afterEach(async () => {
    await app.close();
  });

  it.each([[false], [[]], ['10.0.0.0/8'], ['::/1'], [(): boolean => false]] as const)(
    'ignores the headers of a peer that %p does not trust',
    async (trustProxy) => {
      // Given
      await listen({ trustProxy });

      // Then
      expect(await ask(forwarded)).toEqual(direct);
    },
  );

  it('ignores the headers by default', async () => {
    // Given
    await listen({});

    // Then
    expect(await ask(forwarded)).toEqual(direct);
  });

  it.each([
    ['loopback', '10.0.0.4', ['10.0.0.4']],
    ['loopback, uniquelocal', '203.0.113.7', ['203.0.113.7', '10.0.0.4']],
    [['127.0.0.1', '10.0.0.4'], '203.0.113.7', ['203.0.113.7', '10.0.0.4']],
    ['::ffff:7f00:1/104', '10.0.0.4', ['10.0.0.4']],
    [true, '198.51.100.9', ['198.51.100.9', '203.0.113.7', '10.0.0.4']],
    [(_address: string, hop: number): boolean => hop < 1, '10.0.0.4', ['10.0.0.4']],
  ] as const)('with %p finds the client %s', async (trustProxy, ip, ips) => {
    // Given
    await listen({ trustProxy });

    // Then
    expect(await ask(forwarded)).toEqual({
      ip,
      ips: [...ips],
      protocol: 'https',
      secure: true,
      hostname: 'shop.test',
    });
  });

  it('believes no address a client wrote before that of a trusted proxy', async () => {
    // Given
    await listen({ trustProxy: 'loopback' });

    // When: the client claims to be a trusted address itself
    const client = await ask({ 'x-forwarded-for': '127.0.0.1, 203.0.113.7' });

    // Then
    expect(client).toMatchObject({ ip: '203.0.113.7', ips: ['203.0.113.7'] });
  });

  it.each(['127.1', '0x7f.0.0.1', '2130706433', 'unknown', '127.0.0.1:80'])(
    'does not take %s for a trusted address',
    async (address) => {
      // Given
      await listen({ trustProxy: 'loopback' });

      // Then
      expect(await ask({ 'x-forwarded-for': `203.0.113.7, ${address}` })).toMatchObject({
        ip: address,
      });
    },
  );

  it('goes by the headers that middleware left', async () => {
    // Given
    await listen({ trustProxy: 'loopback' });

    app.use((request: BunHttpRequest, _response: BunHttpResponse, next: NextFunction) => {
      delete request.headers['x-forwarded-for'];
      delete request.headers['x-forwarded-host'];
      delete request.headers['x-forwarded-proto'];
      next();
    });

    // Then
    expect(await ask(forwarded)).toEqual(direct);
  });

  it('knows the client after the answer, for a logger', async () => {
    // Given
    const seen: unknown[] = [];

    await listen({ trustProxy: 'loopback' });

    app.use((request: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
      response.on('finish', () => seen.push(request.ip));
      next();
    });

    // When
    await ask({});
    await ask({ 'x-forwarded-for': '203.0.113.7' });

    // Then
    expect(seen).toEqual([Loopback.host, '203.0.113.7']);
  });

  it('tells its setting to middleware written for Express', async () => {
    // Given
    const settings: unknown[] = [];

    await listen({ trustProxy: 'loopback' });

    app.use((request: BunHttpRequest, _response: BunHttpResponse, next: NextFunction) => {
      settings.push(request.app.get('trust proxy'), request.app.get('etag'));
      next();
    });

    // When
    await ask({});

    // Then
    expect(settings).toEqual(['loopback', undefined]);
  });
});

describe('trustProxy with a value that says nothing clear', () => {
  it.each([
    [1],
    [null],
    [''],
    ['localhost'],
    ['127.1'],
    ['10.0.0.0/0'],
    ['10.0.0.0/33'],
    ['10.0.0.0/x'],
    [['loopback', 7]],
  ])('refuses %p at startup', (trustProxy) => {
    const options: object = { trustProxy };

    expect(() => new BunAdapter({ ...options })).toThrow(InvalidAdapterOptionError);
  });
});
