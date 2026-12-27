import { Module } from '@nestjs/common';
import type { INestApplication, Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { OnGatewayConnection } from '@nestjs/websockets';

import { io } from 'socket.io-client';

import { BunAdapter } from '@nestjs-bun/platform';
import { BunWsServer } from '@nestjs-bun/platform-ws';
import type { BunWsClient } from '@nestjs-bun/platform-ws';

import { RunningApp } from '../../support/running-app.ts';
import { WsClient } from '../support/ws-client.ts';
import { useGracefulShutdown, useLimits, useSocketIoLimits } from './adapter.ts';
import { CatsGateway } from './cats.gateway.ts';
import { CatsIoGateway } from './socket-io.gateway.ts';

const megabyte = 2 ** 20;

/** Looks how much waits for a client before each message. */
@WebSocketGateway({ path: '/cats' })
class WatchingGateway implements OnGatewayConnection {
  @WebSocketServer()
  public readonly server!: BunWsServer;
  public readonly running = Promise.withResolvers<void>();
  public readonly work = Promise.withResolvers<void>();
  public client: BunWsClient | null = null;
  public sent = 0;
  public mostWaiting = 0;

  public handleConnection(client: BunWsClient): void {
    const send = client.send.bind(client);

    this.client = client;

    Object.assign(client, {
      send: (message: string, callback: () => void): void => {
        this.sent++;
        this.mostWaiting = Math.max(this.mostWaiting, client.bufferedAmount);
        send(message, callback);
      },
    });
  }

  @SubscribeMessage('work')
  public async finishWork(): Promise<object> {
    this.running.resolve();
    await this.work.promise;

    return { event: 'done', data: 1 };
  }
}

const start = async (
  providers: Type[],
  useAdapter: (app: INestApplication) => void,
): Promise<{ app: RunningApp; nest: INestApplication }> => {
  @Module({ providers })
  class AppModule {}

  const nest = await NestFactory.create(AppModule, new BunAdapter(), {
    logger: false,
  });

  useAdapter(nest);

  return { nest, app: await RunningApp.start(nest) };
};

const until = async (isDone: () => boolean): Promise<void> => {
  // oxlint-disable-next-line no-await-in-loop -- looks again after each turn
  while (!isDone()) await new Promise(setImmediate);
};

describe('WebSockets / Slow clients', () => {
  it('sends the next part once the last one has left', async () => {
    const { app, nest } = await start([CatsGateway, WatchingGateway], useLimits);

    await using _ = app;
    await using client = await WsClient.connect(`${app.url}/cats`);
    const watch = nest.get(WatchingGateway);

    client.pause();
    client.send('history');
    await until(() => (watch.client?.bufferedAmount ?? 0) > 0);

    expect(watch.sent).toBeLessThan(100);

    client.resume();
    await client.waitForMessages(100);

    expect(watch.mostWaiting).toBeLessThan(2 * megabyte);
  });

  it('drops a client that reads nothing once too much waits for it', async () => {
    const { app, nest } = await start([CatsGateway, WatchingGateway], useLimits);

    await using _ = app;
    await using client = await WsClient.connect(`${app.url}/cats`);
    const { client: known, server } = nest.get(WatchingGateway);

    client.pause();
    for (let i = 0; i < 100; i++) server.broadcast('z'.repeat(megabyte));

    await until(() => known?.readyState === WebSocket.CLOSED);

    expect(server.clients.size).toBe(0);
    client.resume();
  });

  it('lets a running handler answer before the goodbye', async () => {
    const { app, nest } = await start(
      [CatsGateway, WatchingGateway],
      useGracefulShutdown,
    );
    const client = await WsClient.connect(`${app.url}/cats`);
    const { running, work } = nest.get(WatchingGateway);

    client.send('work');
    await running.promise;

    const closed = nest.close();

    work.resolve();

    expect(await client.next()).toEqual({ event: 'done', data: 1 });
    expect(await client.waitForClose()).toBe(1001);
    await closed;
  });

  it('sends the next part once a client of Socket.IO has confirmed the last one', async () => {
    const { app, nest } = await start([CatsIoGateway], useSocketIoLimits);

    await using _ = app;
    const socket = io(app.url, { forceNew: true, transports: ['websocket'] });
    const { promise, resolve } = Promise.withResolvers<void>();
    let parts = 0;

    socket.on('part', (part: string, confirm: () => void) => {
      parts++;
      confirm();
      if (part.startsWith('100:')) resolve();
    });
    socket.emit('history');
    await promise;
    socket.disconnect();

    expect(parts).toBe(100);
    expect(nest.get(CatsIoGateway)).toBeDefined();
  });
});
