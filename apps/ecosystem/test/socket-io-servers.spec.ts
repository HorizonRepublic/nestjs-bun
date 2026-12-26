import { Module } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import type { AbstractHttpAdapter } from '@nestjs/core';
import { NodeAdapter } from '@nestjs/platform-node';
import { IoAdapter } from '@nestjs/platform-socket.io';
import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';

import { createAdapter } from '@socket.io/redis-adapter';
// oxlint-disable-next-line no-restricted-imports -- the client that the adapter of Socket.IO takes
import { createClient } from 'redis';
import { io } from 'socket.io-client';
import type { Socket } from 'socket.io-client';

import { BunAdapter } from '@nestjs-bun/platform';
import { BunIoAdapter } from '@nestjs-bun/platform-socket.io';

import { TestApp } from './testing/test-app.ts';

type IoServer = ReturnType<IoAdapter['createIOServer']>;
type IoClient = Parameters<IoAdapter['bindMessageHandlers']>[0];

interface RoomMessage {
  readonly room: string;
  readonly text: string;
}

@WebSocketGateway({ connectionStateRecovery: { maxDisconnectionDuration: 60_000 } })
class RoomGateway {
  @WebSocketServer()
  private readonly server!: IoServer;

  @SubscribeMessage('join')
  public async join(
    @ConnectedSocket() client: IoClient,
    @MessageBody() room: string,
  ): Promise<string> {
    await client.join(room);

    return room;
  }

  @SubscribeMessage('tell')
  public tell(@MessageBody() { room, text }: RoomMessage): string {
    this.server.to(room).emit('told', text, Buffer.from(text));

    return 'sent';
  }

  @SubscribeMessage('count')
  public async count(): Promise<number> {
    return (await this.server.fetchSockets()).length;
  }

  @SubscribeMessage('ask')
  public async ask(@MessageBody() room: string): Promise<unknown> {
    return this.server.to(room).timeout(5000).emitWithAck('question');
  }
}

@Module({ providers: [RoomGateway] })
class RoomModule {}

// CI has one; without it only that test is left out
const { REDIS_URL: url = '' } = process.env;

const platforms: readonly [string, () => AbstractHttpAdapter, typeof IoAdapter][] = [
  ['BunIoAdapter', (): AbstractHttpAdapter => new BunAdapter(), BunIoAdapter],
  ['IoAdapter', (): AbstractHttpAdapter => new NodeAdapter(), IoAdapter],
];

const waitFor = (client: Socket, event: string): Promise<unknown[]> =>
  new Promise((resolve) => {
    client.once(event, (...values: unknown[]) => {
      resolve(values);
    });
  });

describe.each(platforms)('Socket.IO on %s', (_name, createHttpAdapter, Adapter) => {
  const cleanups: (() => unknown)[] = [];

  const start = async (scale?: ReturnType<typeof createAdapter>): Promise<string> => {
    class ScaledAdapter extends Adapter {
      public override createIOServer(...args: Parameters<IoAdapter['createIOServer']>): IoServer {
        const server = super.createIOServer(...args);

        return scale === undefined ? server : server.adapter(scale);
      }
    }

    const app = await TestApp.start(
      RoomModule,
      createHttpAdapter(),
      (created: INestApplication) => {
        created.useWebSocketAdapter(new ScaledAdapter(created));
      },
    );

    cleanups.push(() => app.close());

    return app.getUrl();
  };

  const connectRedis = async (url: string): Promise<ReturnType<typeof createAdapter>> => {
    const publisher = createClient({ url });
    const subscriber = publisher.duplicate();

    await Promise.all([publisher.connect(), subscriber.connect()]);
    cleanups.unshift(() => Promise.all([publisher.close(), subscriber.close()]));

    return createAdapter(publisher, subscriber);
  };

  const connect = async (origin: string): Promise<Socket> => {
    const client = io(origin, { forceNew: true, reconnectionDelay: 10, transports: ['websocket'] });

    cleanups.push(() => client.disconnect());
    await waitFor(client, 'connect');

    return client;
  };

  afterEach(async () => {
    // Clients first, then applications, then what these need to close
    for (const cleanup of cleanups.splice(0).toReversed()) {
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      await cleanup();
    }
  });

  it('gives a client that lost its connection its rooms and what it has missed', async () => {
    // Given
    const origin = await start();
    const [client, other] = await Promise.all([connect(origin), connect(origin)]);

    await client.emitWithAck('join', 'red');

    const first = waitFor(client, 'told');

    await other.emitWithAck('tell', { room: 'red', text: 'before' });
    await first;

    const { id } = client;
    const missed = waitFor(client, 'told');
    const reconnected = waitFor(client, 'connect');

    // When
    client.io.engine.close();
    await other.emitWithAck('tell', { room: 'red', text: 'missed' });
    await reconnected;

    // Then
    expect((await missed)[0]).toBe('missed');
    expect(client.recovered).toBe(true);
    expect(client.id).toBe(id);
  });

  describe.skipIf(url === '')('with Redis', () => {
    it('reaches the clients of another server', async () => {
      // Given
      const scales = [await connectRedis(url), await connectRedis(url)] as const;
      const origins = [await start(scales[0]), await start(scales[1])] as const;
      const here = await connect(origins[0]);
      const there = await connect(origins[1]);

      await Promise.all([here.emitWithAck('join', 'red'), there.emitWithAck('join', 'red')]);

      // The package subscribes after the start, and tells nobody when it is done
      // oxlint-disable-next-line no-await-in-loop -- asks until the servers see each other
      while ((await here.emitWithAck('count')) !== 2);

      there.on('question', (answer: (text: string) => void) => {
        answer('there');
      });

      here.on('question', (answer: (text: string) => void) => {
        answer('here');
      });

      const told = waitFor(there, 'told');

      // When
      await here.emitWithAck('tell', { room: 'red', text: 'hi' });

      // Then
      expect(await told).toEqual(['hi', expect.objectContaining({ length: 2 })]);
      expect(await here.emitWithAck('count')).toBe(2);

      const answers: unknown = await here.emitWithAck('ask', 'red');

      expect(answers).toEqual(expect.arrayContaining(['here', 'there']));
    });
  });
});
