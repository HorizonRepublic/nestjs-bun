import type { INestApplication } from '@nestjs/common';
import { Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';
import type { BunHttpRequest } from '@nestjs-bun/platform';

import { UpgradeSocket } from '../src/adapters/upgrade-socket.ts';
import { BunSubscriptionServer, BunWsAdapter } from '../src/index.ts';
import type { BunWsAdapterOptions, BunWsClient, SubscriptionServerOptions } from '../src/index.ts';
import { TestingClient } from '../src/testing/testing-client.ts';

@Module({})
class EmptyModule {}

// The answer to a message, the code of the close, or "refused"
const talk = (
  url: string,
  message = 'hi',
  headers: Record<string, string> = {},
): Promise<unknown> =>
  new Promise((resolve) => {
    const socket = new WebSocket(url, { headers });

    socket.addEventListener('open', () => {
      socket.send(message);
    });

    socket.addEventListener('message', ({ data }) => {
      resolve(data);
      socket.close();
    });

    socket.addEventListener('close', ({ code }) => {
      resolve(code);
    });

    socket.addEventListener('error', () => {
      resolve('refused');
    });
  });

const readStatus = async (url: string, headers: Record<string, string> = {}): Promise<number> => {
  const { status } = await fetch(url.replace('ws', 'http'), {
    headers: {
      connection: 'Upgrade',
      upgrade: 'websocket',
      'sec-websocket-version': '13',
      'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
      ...headers,
    },
  });

  return status;
};

describe('BunSubscriptionServer', () => {
  let app: INestApplication;
  let server: BunSubscriptionServer;
  let errors: ReturnType<typeof jest.spyOn>;

  beforeEach(async () => {
    errors = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    app = await NestFactory.create(EmptyModule, new BunAdapter(), { logger: false });
  });

  afterEach(async () => {
    await app.close();
    errors.mockRestore();
  });

  // As GqlSubscriptionService of Nest does it
  const start = async (
    options: SubscriptionServerOptions = {},
    adapterOptions: BunWsAdapterOptions = {},
  ): Promise<string> => {
    server = new BunSubscriptionServer(options);

    app.useWebSocketAdapter(new BunWsAdapter(app, adapterOptions));

    server.on('connection', (client: BunWsClient) => {
      client.on('message', (message: Buffer) => {
        client.send(`got ${String(message)}`);
      });
    });

    app
      .getHttpServer()
      .on('upgrade', (request: BunHttpRequest, socket: UpgradeSocket, head: Buffer) => {
        if (request.url !== '/graphql') {
          socket.destroy();

          return;
        }

        server.handleUpgrade(request, socket, head, (client, incoming) => {
          server.emit('connection', client, incoming);
        });
      });

    await app.listen(0, '127.0.0.1');

    return (await app.getUrl()).replace('http', 'ws');
  };

  it('talks to a client of its path', async () => {
    expect(await talk(`${await start()}/graphql`)).toBe('got hi');
  });

  it('answers 404 on a path that no listener takes', async () => {
    expect(await readStatus(`${await start()}/other`)).toBe(404);
  });

  it('lets no page of another origin in, unless the adapter allows it', async () => {
    // Given
    const origin = 'https://app.example.com';
    const url = await start({}, { allowedOrigins: [origin] });

    // When / Then
    expect(await talk(`${url}/graphql`, 'hi', { origin })).toBe('got hi');
    expect(await readStatus(`${url}/graphql`, { origin: 'https://evil.test' })).toBe(403);
  });

  it('asks verifyClient', async () => {
    // Given
    const url = await start({ verifyClient: ({ req }) => req.headers['x-key'] === '1' });

    // When / Then
    expect(await talk(`${url}/graphql`, 'hi', { 'x-key': '1' })).toBe('got hi');
    expect(await readStatus(`${url}/graphql`)).toBe(401);
  });

  it('closes a client that sends more than maxPayload', async () => {
    expect(await talk(`${await start({ maxPayload: 10 })}/graphql`, 'x'.repeat(11))).toBe(1009);
  });

  it('takes no new client once it is closed', async () => {
    // Given
    const url = await start();

    // When
    server.close();

    // Then
    expect(await readStatus(`${url}/graphql`)).toBe(503);
  });

  it('leaves a message that is no JSON to its listener', async () => {
    // When
    await talk(
      `${await start(
        {},
        {
          messageParser: () => {
            throw new TypeError('no JSON');
          },
        },
      )}/graphql`,
    );

    // Then
    expect(errors).not.toHaveBeenCalled();
  });

  it('refuses clients on the path of a gateway, and says why', async () => {
    // Given
    const adapter = new BunWsAdapter(app);

    adapter.create(0, { path: '/graphql' });

    app.getHttpServer().on('upgrade', (_request: BunHttpRequest, socket: UpgradeSocket) => {
      socket.claim(new BunSubscriptionServer());
    });

    await app.listen(0, '127.0.0.1');

    // When
    const status = await readStatus(`${await app.getUrl()}/graphql`);

    // Then
    expect(status).toBe(500);
    expect(errors).toHaveBeenCalledWith(expect.objectContaining({ name: 'GatewayConflictError' }));
  });

  it('can be made next to a second adapter', () => {
    // Given
    const first = new BunWsAdapter(app);

    // When / Then
    expect(() => new BunWsAdapter(app)).not.toThrow();
    expect(first).toBeInstanceOf(BunWsAdapter);
  });

  it('leaves alone an application that listens already', async () => {
    // Given
    await app.listen(0, '127.0.0.1');

    // When / Then
    expect(() => new BunWsAdapter(app)).not.toThrow();
  });

  it('takes more than a gateway that takes little', async () => {
    // Given
    const adapter = new BunWsAdapter(app);

    adapter.create(0, { path: '/chat', maxPayload: 10 });
    server = new BunSubscriptionServer();

    app
      .getHttpServer()
      .on('upgrade', (request: BunHttpRequest, socket: UpgradeSocket, head: Buffer) => {
        server.handleUpgrade(request, socket, head, (client) => {
          client.on('message', () => {
            client.send('taken');
          });
        });
      });

    await app.listen(0, '127.0.0.1');

    // When / Then
    expect(await talk(`${await app.getUrl()}/graphql`.replace('http', 'ws'), 'x'.repeat(100))).toBe(
      'taken',
    );
  });

  it('works without an adapter for gateways, once it is attached', async () => {
    // Given
    server = new BunSubscriptionServer();
    BunSubscriptionServer.attach(app, { maxPayload: 10 });

    app
      .getHttpServer()
      .on('upgrade', (request: BunHttpRequest, socket: UpgradeSocket, head: Buffer) => {
        server.handleUpgrade(request, socket, head, (client) => {
          client.on('message', () => {
            client.send('taken');
          });
        });
      });

    await app.listen(0, '127.0.0.1');

    const url = `${await app.getUrl()}/graphql`.replace('http', 'ws');

    // When / Then
    expect(await talk(url)).toBe('taken');
    expect(await talk(url, 'x'.repeat(11))).toBe(1009);
  });

  it('is attached once, and only to BunAdapter', () => {
    // Given
    BunSubscriptionServer.attach(app);

    // When / Then
    expect(() => {
      // @ts-expect-error -- an application on another adapter
      BunSubscriptionServer.attach({ getHttpServer: () => ({}) });
    }).toThrow('needs an application on BunAdapter');

    expect(() => {
      BunSubscriptionServer.attach(app);
    }).toThrow('second gateway handler');
  });

  it('takes the options of another one, with the noServer that Nest asks for', () => {
    const { options } = new BunSubscriptionServer({ path: '/graphql', noServer: true });

    expect(new BunSubscriptionServer(options).options).toEqual(options);
  });

  it('refuses options it does not have', () => {
    const options: object = { allowedOrigin: '*' };

    expect(() => new BunSubscriptionServer({ ...options })).toThrow(
      'BunSubscriptionServer has no option "allowedOrigin"',
    );

    expect(() => {
      BunSubscriptionServer.attach(app, { ...options });
    }).toThrow('BunSubscriptionServer.attach() has no option "allowedOrigin"');
  });

  it('refuses the socket of another HTTP server', () => {
    // Given
    server = new BunSubscriptionServer();

    // When / Then
    expect(() => {
      // @ts-expect-error -- a request of node:http
      server.handleUpgrade({}, {}, null, () => undefined);
    }).toThrow('BunAdapter');
  });

  it('leaves the client to the first of two servers', () => {
    // Given
    const socket = new UpgradeSocket();
    const first = new BunSubscriptionServer();
    const wasWritable = socket.writable;

    // When
    socket.claim(first);
    socket.claim(new BunSubscriptionServer());

    // Then: Nest closes a writable one that nobody has claimed
    expect(wasWritable).toBe(true);
    expect(socket.writable).toBe(false);
    expect(socket.settle()).toBe(first);
  });

  it.each([
    ['before', true],
    ['after', false],
  ])('leaves out a client that a listener refused %s it was claimed', (_when, isFirst) => {
    // Given
    const socket = new UpgradeSocket();

    // When
    if (isFirst) socket.destroy();
    socket.claim(new BunSubscriptionServer());
    socket.destroy();

    // Then
    expect(socket.settle()).toBeNull();
    expect(errors).not.toHaveBeenCalled();
  });

  it.each(['write', 'end'] as const)('tells a listener that calls %s() what to use', (method) => {
    expect(() => {
      new UpgradeSocket()[method]();
    }).toThrow('BunSubscriptionServer');
  });

  it.each(['write', 'end', 'destroy'] as const)(
    'logs it once for a listener that calls %s() too late',
    (method) => {
      // Given
      const socket = new UpgradeSocket();

      socket.settle();

      // When
      socket[method]();
      socket.destroy();

      // Then
      expect(socket.readable).toBe(false);
      expect(socket.writable).toBe(false);
      expect(errors.mock.calls).toEqual([[expect.objectContaining({ name: 'RawSocketError' })]]);
    },
  );

  it('takes no more than the adapter, whatever a gateway takes', async () => {
    // Given
    const adapter = new BunWsAdapter(app, { maxPayload: 10 });

    adapter.create(0, { path: '/chat', maxPayload: 1000 });
    server = new BunSubscriptionServer();

    app
      .getHttpServer()
      .on('upgrade', (request: BunHttpRequest, socket: UpgradeSocket, head: Buffer) => {
        server.handleUpgrade(request, socket, head, () => undefined);
      });

    await app.listen(0, '127.0.0.1');

    // When / Then
    expect(await talk(`${await app.getUrl()}/graphql`.replace('http', 'ws'), 'x'.repeat(11))).toBe(
      1009,
    );
  });

  it('still hears a client that reads nothing', async () => {
    // Given
    const heard = Promise.withResolvers<string>();
    const url = await start();

    server.on('connection', (client: BunWsClient) => {
      client.on('message', (message: Buffer) => {
        if (String(message) === 'start') client.send('x'.repeat(8 * 2 ** 20));
        else heard.resolve(String(message));
      });
    });

    const stalled = await TestingClient.openStalled(Number(new URL(url).port), '/graphql');

    // When
    stalled.write(TestingClient.frame('start'));
    await Bun.sleep(20);
    stalled.write(TestingClient.frame('stop'));

    // Then
    expect(await heard.promise).toBe('stop');
    stalled.destroy();
  });

  it('is needed for a listener of "upgrade": without BunWsAdapter there is an error', () => {
    expect(() => app.getHttpServer().on('upgrade', () => undefined)).toThrow(
      expect.objectContaining({ message: expect.stringMatching(/BunWsAdapter.*BunIoAdapter/) }),
    );
  });
});
