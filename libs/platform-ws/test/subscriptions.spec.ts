import type { INestApplication } from '@nestjs/common';
import { Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';
import type { BunHttpRequest } from '@nestjs-bun/platform';

import { UpgradeSocket } from '../src/adapters/upgrade-socket.ts';
import { BunSubscriptionServer, BunWsAdapter } from '../src/index.ts';
import type { BunWsAdapterOptions, BunWsClient, SubscriptionServerOptions } from '../src/index.ts';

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
    expect(socket.server).toBe(first);
  });

  it.each(['write', 'end'] as const)('tells a listener that calls %s() what to use', (method) => {
    expect(() => new UpgradeSocket()[method]()).toThrow('BunSubscriptionServer');
  });

  it('is needed for a listener of "upgrade": without BunWsAdapter there is an error', () => {
    expect(() => app.getHttpServer().on('upgrade', () => undefined)).toThrow('BunWsAdapter');
  });
});
