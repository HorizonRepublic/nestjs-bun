import { once } from 'node:events';
import { connect } from 'node:net';

import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  ConnectedSocket,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';

import { BunAdapter } from '@nestjs-bun/platform';
import type { NestBunApplication } from '@nestjs-bun/platform';
import {
  BunSubscriptionServer,
  BunWsAdapter,
  GatewayPortError,
  SocketClosedError,
} from '@nestjs-bun/platform-ws';
import type {
  BunWsAdapterOptions,
  BunWsClient,
  VerifyClient,
} from '@nestjs-bun/platform-ws';

import { RunningExample } from '../../support/running-example.ts';

const connected: BunWsClient[] = [];

const checkByCallback: VerifyClient = (_info, callback) => {
  callback(false, 429, 'Slow down', { 'Retry-After': '5' });
};

@WebSocketGateway({ path: '/open', maxPayload: 100 })
class OpenGateway {
  public handleConnection(client: BunWsClient): void {
    connected.push(client);
  }

  @SubscribeMessage('state')
  public tell(
    @ConnectedSocket() {
      readyState,
      bufferedAmount,
      isPaused,
      protocol,
    }: BunWsClient,
  ): object {
    return {
      event: 'state',
      data: { readyState, bufferedAmount, isPaused, protocol },
    };
  }
}

@WebSocketGateway({ path: '/closed', verifyClient: () => false })
class ClosedGateway {}

@WebSocketGateway({
  path: '/failing',
  verifyClient: () => Promise.reject(new TypeError('Down')),
})
class FailingGateway {}

@WebSocketGateway({ path: '/busy', verifyClient: checkByCallback })
class BusyGateway {}

@Module({ providers: [OpenGateway, ClosedGateway, FailingGateway, BusyGateway] })
class GatewaysModule {}

@Module({})
class EmptyModule {}

const quiet = { logger: false, abortOnError: false } as const;

/** The first line of the answer to a handshake, and the rest of it. */
const shakeHands = async (
  port: number,
  path: string,
  headers = '',
): Promise<string> => {
  const socket = connect(port, '127.0.0.1');

  socket.write(
    `GET ${path} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n${headers}\r\n`,
  );

  const [answer] = await once(socket, 'data');

  socket.destroy();

  return String(answer);
};

const open = async (url: string): Promise<WebSocket> => {
  const socket = new WebSocket(url);

  await once(socket, 'open');

  return socket;
};

const readNext = async (socket: WebSocket): Promise<unknown> => {
  const [{ data }] = await once(socket, 'message');

  return JSON.parse(data);
};

/** The answer to a page of a host that only begins like the one that is allowed. */
const askWith = async (allowed: RegExp): Promise<string> => {
  const other = await NestFactory.create(GatewaysModule, new BunAdapter(), quiet);

  other.useWebSocketAdapter(new BunWsAdapter(other, { allowedOrigins: allowed }));
  await other.listen(0, '127.0.0.1');

  const answer = await shakeHands(
    Number(new URL(await other.getUrl()).port),
    '/open',
    'Origin: https://cats.example.evil.example\r\n',
  );

  await other.close();

  return answer;
};

describe('Reference / platform-ws', () => {
  let app: NestBunApplication;
  let port: number;

  beforeAll(async () => {
    app = await NestFactory.create(GatewaysModule, new BunAdapter(), quiet);
    app.useWebSocketAdapter(new BunWsAdapter(app));
    await app.listen(0, '127.0.0.1');
    port = Number(new URL(await app.getUrl()).port);
  });

  afterAll(async () => {
    await app.close();
  });

  it('shows a gateway that works', async () => {
    await using example = await RunningExample.start(
      'reference/platform-ws/main.ts',
    );

    const socket = await open(`ws://localhost:${example.port}/cats`);
    const followed = readNext(socket);

    socket.send(JSON.stringify({ event: 'follow', data: 'Tom' }));
    expect(await followed).toEqual({ event: 'following', data: 'Tom' });

    const fed = readNext(socket);

    socket.send(JSON.stringify({ event: 'feed', data: 'Tom' }));
    expect(await fed).toEqual({ event: 'meow', data: 'Tom' });

    for (const event of ['follow', 'feed']) {
      const refused = readNext(socket);

      socket.send(JSON.stringify({ event, data: 'orders of Ann' }));
      // oxlint-disable-next-line no-await-in-loop -- one answer after the other
      expect(await refused).toMatchObject({
        event: 'exception',
        data: { cause: { pattern: event } },
      });
    }

    socket.close();
  });

  it.each([
    ['/open', '', '101 Switching Protocols'],
    ['/open', 'Origin: https://evil.example\r\n', '403 Forbidden'],
    ['/open', 'Origin: http://127.0.0.1:8080\r\n', '101 Switching Protocols'],
    ['/open', 'Sec-WebSocket-Protocol: a, a\r\n', '400 Bad Request'],
    ['/closed', '', '401 Unauthorized'],
    ['/failing', '', '500 Internal Server Error'],
    ['/busy', '', '429 Too Many Requests'],
    ['/none', '', '404 Not Found'],
  ])('answers a handshake for %s with %j: %s', async (path, headers, status) => {
    expect(await shakeHands(port, path, headers)).toStartWith(
      `HTTP/1.1 ${status}`,
    );
  });

  it.each<[BunWsAdapterOptions, string]>([
    [
      { idleTimeout: 30 },
      'got 30; use milliseconds, not the seconds of Bun.serve',
    ],
    [{ idleTimeout: 960_001 }, '1000 to 960000'],
    [{ stalledTimeout: 500 }, 'milliseconds from 1000, or 0'],
    [{ maxPayload: 0 }, 'a number above 0'],
    [{ maxConcurrentMessages: 1.5 }, 'a whole number above 0'],
    [{ allowedOrigins: 'https://cats.example/' }, 'without a path'],
    [Object({ cors: true }), 'browsers do not apply CORS to WebSocket'],
  ])('stops the start for %j', (options, message) => {
    expect(() => new BunWsAdapter(app, options)).toThrow(message);
  });

  it('closes with the codes that the page names', async () => {
    const large = await open(`ws://127.0.0.1:${port}/open`);
    const largeClosed = once(large, 'close');

    large.send('a'.repeat(101));
    expect((await largeClosed)[0]).toMatchObject({ code: 1009 });

    const socket = await open(`ws://127.0.0.1:${port}/open`);
    const closed = once(socket, 'close');
    const client = connected.at(-1);

    expect(() => client?.close(1006)).toThrow('cannot close with the code 1006');
    expect(() => client?.close(4000, 'a'.repeat(124))).toThrow('123 bytes');
    client?.close(4000, 'Bye');

    expect((await closed)[0]).toMatchObject({ code: 4000, reason: 'Bye' });
    expect(client?.readyState).toBe(3);

    const failure = Promise.withResolvers<unknown>();

    client?.send('late', failure.resolve);
    expect(await failure.promise).toBeInstanceOf(SocketClosedError);
  });

  it('finds a RegExp in a longer host, unless it has an end', async () => {
    expect(await askWith(/^https:\/\/cats\.example/)).toStartWith('HTTP/1.1 101');
    expect(await askWith(/^https:\/\/cats\.example$/)).toStartWith(
      'HTTP/1.1 403',
    );
  });

  it('tells the state of a client', async () => {
    const socket = await open(`ws://127.0.0.1:${port}/open`);
    const state = readNext(socket);

    socket.send(JSON.stringify({ event: 'state' }));

    expect(await state).toEqual({
      event: 'state',
      data: { readyState: 1, bufferedAmount: 0, isPaused: false, protocol: '' },
    });

    socket.close();
  });

  it('stops the start when the port of a gateway is taken', async () => {
    const taken = Bun.serve({ port: 0, fetch: () => new Response() });
    const adapter = new BunWsAdapter(app);

    const create = (): unknown => adapter.create(Number(taken.port));

    expect(create).toThrow(GatewayPortError);
    expect(create).toThrow(expect.objectContaining({ port: taken.port }));
    await taken.stop(true);
  });

  it('answers a plain request to the port of a gateway with a 426', async () => {
    const adapter = new BunWsAdapter(app);
    const probe = Bun.serve({ port: 0, fetch: () => new Response() });
    const free = Number(probe.port);

    await probe.stop(true);
    adapter.create(free);

    expect((await fetch(`http://127.0.0.1:${free}/`)).status).toBe(426);
    expect(await shakeHands(free, '/none')).toStartWith('HTTP/1.1 426');
    await adapter.dispose();
  });

  it('opens a server for subscriptions on BunAdapter only', async () => {
    const other = await NestFactory.create(EmptyModule, new BunAdapter(), quiet);

    expect(() => {
      BunSubscriptionServer.attach(other, {
        allowedOrigins: ['https://cats.example'],
      });
    }).not.toThrow();

    expect(new BunSubscriptionServer({ path: '/graphql' }).options).toEqual({
      path: '/graphql',
      noServer: true,
    });

    await other.close();
  });
});
