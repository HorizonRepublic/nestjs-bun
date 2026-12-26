import { AsyncLocalStorage } from 'node:async_hooks';

import { Logger } from '@nestjs/common';
import { Controller, Get, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { WebSocketGateway, WebSocketServer, SubscribeMessage } from '@nestjs/websockets';
import type { OnGatewayConnection, OnGatewayDisconnect, OnGatewayInit } from '@nestjs/websockets';

import type { Server, Socket } from 'socket.io';
import { io as connect } from 'socket.io-client';

import { BunAdapter } from '@nestjs-bun/platform';
import type { NestBunApplication } from '@nestjs-bun/platform';
import type { GatewayHandler } from '@nestjs-bun/platform/internal';

import { GatewayConflictError } from '../src/errors/gateway-conflict.error.ts';
import { BunIoAdapter, GatewayPortError } from '../src/index.ts';
import type { IoServer, IoServerOptions } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';
import { TestingSockets } from '../src/testing/testing-sockets.ts';

interface Listening {
  readonly http: BunAdapter;
  create(this: void, options: object): IoServer;
  closeFirst(this: void): Promise<void>;
}

const readPort = (address: { port: number } | string | null): number =>
  typeof address === 'object' ? (address?.port ?? 0) : 0;

// A bare socket that joins the room "slow", and stops reading once it is in
const openSlow = async (port: number): Promise<Bun.Socket> => {
  const { promise: isJoined, resolve } = Promise.withResolvers<void>();

  let received = '';
  let isPaused = false;

  const slow = await Bun.connect({
    hostname: '127.0.0.1',
    port,
    socket: {
      data: (socket, data): void => {
        const wasOpen = received.includes('101 Switching');

        received += data.toString();

        if (!wasOpen && received.includes('101 Switching')) {
          socket.write(Loopback.maskText('40'));
          socket.write(Loopback.maskText('420["slow"]'));
        }

        // Once, as a test may let it read on
        if (!isPaused && received.includes('430[1]')) {
          isPaused = true;
          socket.pause();
          resolve();
        }
      },
    },
  });

  slow.write(
    [
      'GET /socket.io/?EIO=4&transport=websocket HTTP/1.1',
      'Host: 127.0.0.1',
      'Connection: Upgrade',
      'Upgrade: websocket',
      'Sec-WebSocket-Version: 13',
      'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
      '\r\n',
    ].join('\r\n'),
  );

  await isJoined;

  return slow;
};

// With one gateway for 100 bytes
const listen = async (...others: readonly GatewayHandler[]): Promise<Listening> => {
  const http = new BunAdapter();

  http.initHttpServer({});

  const sut = new BunIoAdapter(http.getHttpServer());

  const create = (options: object): IoServer =>
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Nest passes on what a gateway sets
    sut.createIOServer(0, options as IoServerOptions);

  const first = create({ maxHttpBufferSize: 100 });

  for (const other of others) http.getHttpServer().handleGateways(other);

  await new Promise<void>((resolve) => {
    http.listen(0, '127.0.0.1', resolve);
  });

  return { create, http, closeFirst: () => sut.close(first) };
};

describe('Servers of BunIoAdapter', () => {
  it('serves gateways on different paths apart', async () => {
    // Given
    @WebSocketGateway({ path: '/one' })
    class OneGateway {
      @SubscribeMessage('name')
      public name(): string {
        return 'one';
      }
    }

    @WebSocketGateway({ path: '/two', maxHttpBufferSize: 100 })
    class TwoGateway {
      @SubscribeMessage('name')
      public name(): string {
        return 'two';
      }
    }

    const sut = await TestingSockets.start({ providers: [OneGateway, TwoGateway] });

    // When
    const one = await sut.open('/', { path: '/one', transports: ['websocket'] });
    const two = await sut.open('/', { path: '/two', transports: ['websocket'] });
    const large = 'a'.repeat(200);

    // Then
    expect(await one.emitWithAck('name', large)).toBe('one');
    expect(await two.emitWithAck('name')).toBe('two');

    two.emit('name', large);
    expect(await TestingSockets.once(two, 'disconnect')).toBe('transport close');
    expect(await one.emitWithAck('name')).toBe('one');

    await sut.close();
  });

  it('serves a gateway on a port of its own, until the application closes', async () => {
    // Given
    const port = await Loopback.findFreePort();

    @WebSocketGateway(port)
    class OwnGateway {
      @SubscribeMessage('name')
      public name(): string {
        return 'own';
      }
    }

    const sut = await TestingSockets.start({ providers: [OwnGateway] });

    // When
    const client = await sut.open('/', {}, port);

    // Then
    expect(await client.emitWithAck('name')).toBe('own');
    expect((await fetch(`http://127.0.0.1:${port}/`)).status).toBe(404);
    expect((await sut.ask('transport=polling')).status).toBe(404);

    await sut.close();
    await expect(fetch(`http://127.0.0.1:${port}/`)).rejects.toThrow('Unable to connect');
  });

  it('tells the clients of a port of its own that it closes, without an application to ask', async () => {
    // Given
    const port = await Loopback.findFreePort();
    const reasons: unknown[] = [];

    @WebSocketGateway(port)
    class OwnGateway implements OnGatewayDisconnect {
      public handleDisconnect(_client: Socket, reason: unknown): void {
        reasons.push(reason);
      }
    }

    @Module({ providers: [OwnGateway] })
    class OwnModule {}

    const app = await NestFactory.create<NestBunApplication>(OwnModule, new BunAdapter(), {
      forceCloseConnections: true,
      logger: false,
    });

    app.useWebSocketAdapter(new BunIoAdapter());
    await app.init();

    const client = connect(`http://127.0.0.1:${port}`, { transports: ['polling'] });

    await TestingSockets.once(client, 'connect');

    // When
    await app.close();

    // Then
    expect(reasons).toEqual(['server shutting down']);
    client.close();
  });

  it('lets a client of a port of its own read all, without an application to ask', async () => {
    // Given
    const port = await Loopback.findFreePort();
    const size = 3e7;

    @WebSocketGateway(port)
    class LargeGateway {
      @WebSocketServer()
      public server!: Server;
    }

    @Module({ providers: [LargeGateway] })
    class LargeModule {}

    const app = await NestFactory.create<NestBunApplication>(LargeModule, new BunAdapter(), {
      logger: false,
    });

    app.useWebSocketAdapter(new BunIoAdapter());
    await app.init();

    const client = connect(`http://127.0.0.1:${port}`, { transports: ['websocket'] });

    await TestingSockets.once(client, 'connect');

    const received = TestingSockets.once(client, 'large');

    app.get(LargeGateway).server.emit('large', Buffer.alloc(size));

    // When
    await app.close();

    // Then
    expect(await received).toHaveLength(size);
    client.close();
  });

  it.each([
    [true, 0, 1500],
    [false, 9900, 12_000],
  ])(
    'waits once on a port of its own without an application, forceCloseConnections: %p',
    async (forceCloseConnections, least, most) => {
      // Given
      const port = await Loopback.findFreePort();
      const isAsked = Promise.withResolvers<void>();

      @WebSocketGateway(port, {
        allowRequest: (request: { url?: string }, decide: (error: null, ok: boolean) => void) => {
          if (request.url?.includes('polling') === true) isAsked.resolve();
          else decide(null, true);
        },
      })
      class SilentGateway {
        @SubscribeMessage('slow')
        public join(): number {
          return 1;
        }
      }

      @Module({ providers: [SilentGateway] })
      class SilentModule {}

      const app = await NestFactory.create<NestBunApplication>(SilentModule, new BunAdapter(), {
        forceCloseConnections,
        logger: false,
      });

      app.useWebSocketAdapter(new BunIoAdapter());
      await app.init();

      const slow = await openSlow(port);

      const answer = Promise.allSettled([
        fetch(`http://127.0.0.1:${port}/socket.io/?EIO=4&transport=polling`),
      ]);

      await isAsked.promise;

      const startedAt = performance.now();

      // When
      await app.close();

      // Then
      const took = performance.now() - startedAt;

      slow.end();
      await answer;
      expect(took).toBeWithin(least, most);
    },
    20_000,
  );

  it('shares a port of its own between paths, the largest messages first', async () => {
    // Given
    const port = await Loopback.findFreePort();

    @WebSocketGateway(port, { path: '/small', maxHttpBufferSize: 10 })
    class SmallGateway {}

    @WebSocketGateway(port, { path: '/large' })
    class LargeGateway {}

    // Then
    await expect(TestingSockets.start({ providers: [SmallGateway, LargeGateway] })).rejects.toThrow(
      GatewayConflictError,
    );

    const sut = await TestingSockets.start({ providers: [LargeGateway, SmallGateway] });

    await sut.open('/', { path: '/small' }, port);
    await sut.open('/', { path: '/large' }, port);
    await sut.close();
  });

  it('opens a gateway again on a port of its own, up to the size it began with', async () => {
    // Given
    const port = await Loopback.findFreePort();
    const sut = new BunIoAdapter();
    const options = { path: '/a', maxHttpBufferSize: 100 };

    const create = (extra: object = {}): IoServer =>
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Nest passes on what a gateway sets
      sut.createIOServer(port, { ...options, ...extra } as IoServerOptions);

    await sut.close(create());

    // Then
    expect(() => create({ maxHttpBufferSize: 101 })).toThrow(GatewayConflictError);
    expect(() => create({ perMessageDeflate: true })).toThrow(GatewayConflictError);
    expect(() => create()).not.toThrow();

    await sut.dispose();
  });

  it('opens a gateway again after the application has listened again without any', async () => {
    // Given
    const http = new BunAdapter();

    const listen = (): Promise<void> =>
      new Promise((resolve) => {
        http.listen(0, '127.0.0.1', resolve);
      });

    http.initHttpServer({});

    const sut = new BunIoAdapter(http.getHttpServer());
    const first = sut.createIOServer(0);

    await listen();
    await sut.close(first);
    await http.close();

    // When
    await listen();

    const server = sut.createIOServer(0);

    server.on('connection', (socket: Socket) => {
      socket.on('echo', (text: string, reply: (text: string) => void) => {
        reply(text);
      });
    });

    const client = connect(`http://127.0.0.1:${readPort(http.getHttpServer().address())}`, {
      transports: ['websocket'],
    });

    // Then
    expect(await client.emitWithAck('echo', 'again')).toBe('again');
    client.close();
    await sut.close(server);
    await http.close();
  });

  describe('while the application listens', () => {
    // As that of GraphQL subscriptions
    const subscriptions: GatewayHandler = {
      websocket: { maxPayloadLength: 2 ** 20, perMessageDeflate: true, message: () => undefined },
      serves: () => false,
      owns: () => false,
      listenForUpgrades: () => undefined,
      handle: () => Promise.resolve(undefined),
    };

    it('refuses a gateway that asks for more than the server has started with', async () => {
      // Given
      const { create, http, closeFirst } = await listen();

      await closeFirst();

      // Then
      expect(() => create({})).toThrow('"maxHttpBufferSize" before the application listens');

      expect(() => create({ maxHttpBufferSize: 9, perMessageDeflate: true })).toThrow(
        '"perMessageDeflate" before the application listens',
      );

      expect(() => create({ maxHttpBufferSize: 100 })).not.toThrow();

      await http.close();
    });

    it('takes one that only polls, whose size does not count for others', async () => {
      // Given
      const { create, http } = await listen();
      const transports = ['polling'];

      // Then
      expect(() => create({ path: '/a', maxHttpBufferSize: 5e6, transports })).not.toThrow();
      expect(() => create({ path: '/b', maxHttpBufferSize: 5e6 })).toThrow(GatewayConflictError);

      expect(() => create({ path: '/c', maxHttpBufferSize: 2e8, transports })).toThrow(
        GatewayConflictError,
      );

      await http.close();
    });

    it('takes one that fits what others have asked of the server', async () => {
      // Given
      const { create, http, closeFirst } = await listen(subscriptions);

      await closeFirst();

      // Then
      expect(() => create({ perMessageDeflate: true })).not.toThrow();

      await http.close();
    });

    it('names a path that is taken before a size that does not fit', async () => {
      // Given
      const { create, http } = await listen();

      // Then
      expect(() => create({})).toThrow('Two Socket.IO servers on the path "/socket.io/"');

      await http.close();
    });
  });

  it('takes the application only once it can serve it', async () => {
    // Given
    const http = new BunAdapter();

    http.initHttpServer({});

    const httpServer = http.getHttpServer();
    const sut = new BunIoAdapter(httpServer);

    await new Promise<void>((resolve) => {
      httpServer.listen(0, '127.0.0.1', resolve);
    });

    // Then
    expect(() => sut.createIOServer(0)).toThrow('already listening');
    expect(() => sut.createIOServer(0)).toThrow('already listening');

    await http.close();
  });

  it('refuses a second server on a path', () => {
    // Given
    const http = new BunAdapter();

    http.initHttpServer({});

    const sut = new BunIoAdapter(http.getHttpServer());

    sut.createIOServer(0);

    // Then
    expect(() => sut.createIOServer(0)).toThrow(GatewayConflictError);
  });

  it('frees the path of a server that closed', async () => {
    // Given
    const http = new BunAdapter();

    http.initHttpServer({});

    const httpServer = http.getHttpServer();
    const sut = new BunIoAdapter(httpServer);
    const server = sut.createIOServer(0);

    await new Promise<void>((resolve) => {
      httpServer.listen(0, '127.0.0.1', resolve);
    });

    const poll = async (): Promise<number> => {
      const port = readPort(httpServer.address());
      const url = `http://127.0.0.1:${port}/socket.io/?EIO=4&transport=polling`;

      return (await fetch(url)).status;
    };

    // One that takes its time, such as that of Redis
    const isLeft = Promise.withResolvers<void>();

    server.of('/').adapter.close = (): Promise<void> => isLeft.promise;

    // When
    const statuses = [await poll()];
    const closing = sut.close(server);

    statuses.push(await poll());
    isLeft.resolve();
    await closing;

    const next = sut.createIOServer(0);

    statuses.push(await poll());

    // Then
    expect(statuses).toEqual([200, 503, 200]);

    await sut.close(next);
    await http.close();
  });

  it.each<[string, (server: Server) => void]>([
    ['has not got everything', (): void => {}],
    [
      'was disconnected before',
      (server): void => {
        server.disconnectSockets(true);
      },
    ],
  ])('lets go of a polling client that %s', async (_name, prepare) => {
    // Given
    @WebSocketGateway({ pingInterval: 60_000 })
    class NewsGateway {
      @WebSocketServer()
      public readonly server!: Server;
    }

    const sut = await TestingSockets.start({ providers: [NewsGateway] });
    const { server } = sut.app.get(NewsGateway);
    const packet = await (await sut.ask('transport=polling')).text();
    const { sid }: { sid: string } = JSON.parse(packet.slice(1));

    await sut.ask(`transport=polling&sid=${sid}`, { method: 'POST', body: '40' });
    expect(server.engine).toMatchObject({ clientsCount: 1 });

    // When: it does not poll, so all of this waits
    server.emit('news');
    prepare(server);
    await sut.close();

    // Then
    expect(server.engine).toMatchObject({ clientsCount: 0 });
  });

  it.each<[string, (wait: () => Promise<void>) => Partial<IoServerOptions>]>([
    [
      'allowRequest',
      (wait): Partial<IoServerOptions> => ({
        cors: { origin: '*' },

        // oxlint-disable-next-line typescript/no-misused-promises -- async functions are passed too
        allowRequest: async (_request, callback): Promise<void> => {
          await wait();
          callback(null, true);
        },
      }),
    ],
    [
      'cors.origin',
      (wait): Partial<IoServerOptions> => ({
        cors: {
          // oxlint-disable-next-line typescript/no-misused-promises -- async functions are passed too
          origin: async (_origin, callback): Promise<void> => {
            await wait();
            callback(null, true);
          },
        },
      }),
    ],
  ])('takes no client that %s lets in after the server closed', async (_name, build) => {
    // Given
    const isAsked = Promise.withResolvers<void>();
    const verdict = Promise.withResolvers<void>();

    const options = build(async () => {
      isAsked.resolve();
      await verdict.promise;
    });

    const http = new BunAdapter();

    http.initHttpServer({});

    const httpServer = http.getHttpServer();
    const sut = new BunIoAdapter(httpServer);

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Nest passes on what a gateway sets
    const server = sut.createIOServer(0, options as IoServerOptions);

    await new Promise<void>((resolve) => {
      httpServer.listen(0, '127.0.0.1', resolve);
    });

    const port = readPort(httpServer.address());

    const answer = fetch(`http://127.0.0.1:${port}/socket.io/?EIO=4&transport=polling`, {
      headers: { origin: 'https://app.test' },
    });

    // When
    await isAsked.promise;
    await sut.close(server);
    verdict.resolve();

    // Then
    expect((await answer).status).toBe(403);
    expect(server.engine).toMatchObject({ clientsCount: 0 });

    await http.close();
  });

  it('takes messages above the 16 MiB that Bun allows by default', async () => {
    // Given
    @WebSocketGateway({ maxHttpBufferSize: 2e7 })
    class LargeGateway {
      @SubscribeMessage('size')
      public measure(_client: Socket, text: string): number {
        return text.length;
      }
    }

    const sut = await TestingSockets.start({ providers: [LargeGateway] });
    const client = await sut.open('/', { transports: ['websocket'] });

    // Then
    expect(await client.emitWithAck('size', 'a'.repeat(1.8e7))).toBe(1.8e7);

    await sut.close();
  });

  it('does not start with a gateway whose port is taken', async () => {
    // Given
    const other = Bun.serve({ port: 0, fetch: () => new Response('other') });

    @WebSocketGateway(other.port)
    class LateGateway {}

    // Then
    await expect(TestingSockets.start({ providers: [LateGateway] })).rejects.toThrow(
      GatewayPortError,
    );

    await other.stop(true);
  });

  it.each(['polling', 'websocket'])(
    'goes on when a listener of the engine fails over %s',
    async (transport) => {
      // Given
      @WebSocketGateway()
      class FragileGateway implements OnGatewayConnection {
        public handleConnection({ conn }: Socket): void {
          conn.on('packet', ({ data }: { data?: unknown }) => {
            if (String(data).includes('boom')) throw new TypeError('on purpose');
          });
        }

        @SubscribeMessage('name')
        public name(): string {
          return 'here';
        }
      }

      const sut = await TestingSockets.start({ providers: [FragileGateway] });
      const fragile = await sut.open('/', { transports: [transport] });
      const other = await sut.open('/', { transports: [transport] });

      // When
      fragile.emit('boom');
      await Bun.sleep(20);

      // Then
      expect(await other.emitWithAck('name')).toBe('here');

      await sut.close();
    },
  );

  it('works through a subclass written for IoAdapter', async () => {
    // Given
    class ConfiguredAdapter extends BunIoAdapter {
      public override createIOServer(port: number, options?: IoServerOptions): IoServer {
        const server = super.createIOServer(
          port,
          Object.assign({}, options, { cors: { origin: 'https://app.test' } }),
        );

        server.use((socket, next) => {
          socket.data.user = 'ann';
          next();
        });

        return server;
      }
    }

    @WebSocketGateway()
    class UserGateway {
      @SubscribeMessage('user')
      public user(client: Socket): unknown {
        return client.data.user;
      }
    }

    @Module({ providers: [UserGateway] })
    class UserModule {}

    const app = await NestFactory.create<NestBunApplication>(UserModule, new BunAdapter(), {
      logger: false,
    });

    app.useWebSocketAdapter(new ConfiguredAdapter(app));
    await app.listen(0, '127.0.0.1');

    // When
    const client = TestingSockets.attach(app);
    const page = await client.open('/', { extraHeaders: { origin: 'https://app.test' } });

    // Then
    expect(await page.emitWithAck('user')).toBe('ann');

    expect(
      (await client.ask('transport=polling', { headers: { origin: 'https://evil.test' } })).status,
    ).toBe(403);

    await client.close();
  });

  it('leaves volatile messages out for a client that does not read, and keeps it', async () => {
    // Given
    const reasons: string[] = [];

    @WebSocketGateway()
    class TickerGateway implements OnGatewayConnection {
      @WebSocketServer()
      private readonly server!: Server;

      public handleConnection(client: Socket): void {
        client.on('disconnect', (reason) => reasons.push(reason));
      }

      @SubscribeMessage('tick')
      public tick(): number {
        for (let sent = 0; sent < 200; sent += 1) {
          this.server.to('slow').volatile.emit('data', Buffer.alloc(1e5), Buffer.alloc(10));
        }

        return this.server.engine.clientsCount;
      }

      @SubscribeMessage('slow')
      public async join(client: Socket): Promise<number> {
        await client.join('slow');

        return 1;
      }
    }

    const sut = await TestingSockets.start(
      { providers: [TickerGateway] },
      { maxSendBufferSize: 1e6 },
    );

    const good = await sut.open('/', { transports: ['websocket'] });
    const slow = await openSlow(sut.port);

    // When: 20 MB, of which the buffer would hold one
    await good.emitWithAck('tick');
    await Bun.sleep(20);

    // Then
    expect(await good.emitWithAck('tick')).toBe(2);
    expect(reasons).toEqual([]);

    slow.end();
    await sut.close();
  });

  it('sends more at once than a client can read at once', async () => {
    // Given
    @WebSocketGateway()
    class BurstGateway {
      @SubscribeMessage('burst')
      public burst(client: Socket): number {
        for (let sent = 0; sent < 24; sent += 1) client.emit('data', 'a'.repeat(2 ** 20));

        return 24;
      }
    }

    const sut = await TestingSockets.start({ providers: [BurstGateway] });
    const client = await sut.open('/', { transports: ['websocket'] });
    let received = 0;

    client.on('data', () => {
      received += 1;
    });

    // When / Then
    expect(await client.emitWithAck('burst')).toBe(24);
    expect(received).toBe(24);
    await sut.close();
  });

  it('drops a client that has stopped reading, long before maxSendBufferSize', async () => {
    // Given
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const reasons: string[] = [];

    @WebSocketGateway()
    class NewsGateway implements OnGatewayConnection {
      @WebSocketServer()
      private readonly server!: Server;

      public handleConnection(client: Socket): void {
        client.on('disconnect', (reason) => reasons.push(reason));
      }

      @SubscribeMessage('slow')
      public join(): number {
        return 1;
      }

      public tell(): void {
        for (let sent = 0; sent < 60; sent += 1) this.server.emit('data', 'a'.repeat(1e5));
      }
    }

    const sut = await TestingSockets.start(
      { providers: [NewsGateway] },
      { stalledBufferSize: 1e5, stalledTimeout: 1000 },
    );

    const good = await sut.open('/', { transports: ['websocket'] });
    const slow = await openSlow(sut.port);

    // When
    sut.app.get(NewsGateway).tell();
    await TestingSockets.until(() => reasons.length > 0);

    // Then
    expect(good.connected).toBe(true);
    expect(reasons).toEqual(['transport close']);
    expect(warn).toHaveBeenCalledTimes(1);

    warn.mockRestore();
    slow.end();
    await sut.close();
  });

  it('tells of a dropped client without the context of the one that came first', async () => {
    // Given
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const context = new AsyncLocalStorage<string>();
    const stores: unknown[] = [];

    @WebSocketGateway()
    class StoreGateway implements OnGatewayInit<Server>, OnGatewayDisconnect {
      @WebSocketServer()
      private readonly server!: Server;

      public afterInit(server: Server): void {
        server.engine.use((_request: unknown, _response: unknown, next: () => void) => {
          context.enterWith('a client');
          next();
        });
      }

      public handleDisconnect(): void {
        stores.push(context.getStore() ?? 'none');
      }

      @SubscribeMessage('slow')
      public join(): number {
        return 1;
      }

      public tell(): void {
        for (let sent = 0; sent < 60; sent += 1) this.server.emit('data', 'a'.repeat(1e5));
      }
    }

    const sut = await TestingSockets.start(
      { providers: [StoreGateway] },
      { stalledBufferSize: 1e5, stalledTimeout: 1000 },
    );

    await sut.open('/', { transports: ['websocket'] });

    const slow = await openSlow(sut.port);

    // When
    sut.app.get(StoreGateway).tell();
    await TestingSockets.until(() => stores.length > 0);

    // Then
    warn.mockRestore();
    slow.end();
    await sut.close();
    expect(stores[0]).toBe('none');
  });

  it('does not take the welcome of a client for a message of the application', async () => {
    // Given
    const drained = jest.fn();

    @WebSocketGateway()
    class WelcomeGateway implements OnGatewayConnection {
      public handleConnection(client: Socket): void {
        client.conn.once('drain', drained);
      }

      @SubscribeMessage('send')
      public send(client: Socket): void {
        client.emit('data', drained.mock.calls.length);
      }
    }

    const sut = await TestingSockets.start({ providers: [WelcomeGateway] });
    const client = await sut.open('/', { transports: ['websocket'] });
    const received = TestingSockets.once(client, 'data');

    await Bun.sleep(20);

    // When
    client.emit('send');

    // Then
    expect(await received).toBe(0);
    await TestingSockets.until(() => drained.mock.calls.length === 1);
    await sut.close();
  });

  describe('when it closes with much still to send', () => {
    @WebSocketGateway()
    class LastGateway {
      @WebSocketServer()
      public server!: Server;

      @SubscribeMessage('slow')
      public join(): number {
        return 1;
      }

      public say(): void {
        this.server.emit('large', Buffer.alloc(3e7));
        this.server.emit('last');
      }
    }

    it.each<[string, (sut: TestingSockets) => Promise<unknown>]>([
      ['the application', (sut): Promise<unknown> => sut.app.close()],
      ['the gateway itself', (sut): Promise<unknown> => sut.app.get(LastGateway).server.close()],
      [
        'the application, after the gateway has disconnected them,',
        (sut): Promise<unknown> => {
          sut.app.get(LastGateway).server.disconnectSockets(true);

          return sut.app.close();
        },
      ],
    ])('lets its clients read all when %s closes it', async (_who, close) => {
      // Given
      const sut = await TestingSockets.start({ providers: [LastGateway] });
      const client = await sut.open('/', { transports: ['websocket'] });
      const events: string[] = [];

      client.on('last', () => events.push('last'));
      client.on('disconnect', (reason) => events.push(reason));
      sut.app.get(LastGateway).say();

      // When
      await close(sut);

      // Then
      await TestingSockets.until(() => events.length === 2);
      expect(events[0]).toBe('last');
      await sut.close();
    });

    it('lets a slow client that sends on its part read all', async () => {
      // Given
      const sut = await TestingSockets.start({ providers: [LastGateway] });
      const slow = await openSlow(sut.port);
      const isOver = Promise.withResolvers<void>();

      let received = 0;

      const reader = setInterval(() => {
        slow.resume();
        slow.write(Loopback.maskText('42["other"]'));
      }, 5);

      slow.reload({
        socket: {
          data: (socket, data): void => {
            received += data.length;
            socket.pause();

            // As every client answers a ping
            const probe = Loopback.readPing(data);

            if (probe !== null) socket.write(Loopback.maskPong(probe));
          },
          close: (): void => {
            isOver.resolve();
          },
        },
      });

      sut.app.get(LastGateway).say();

      // When
      await sut.app.close();
      await isOver.promise;
      clearInterval(reader);

      // Then
      expect(received).toBeGreaterThan(3e7);
    });

    it('answers new requests with a 503 while a client still reads', async () => {
      // Given
      const sut = await TestingSockets.start(
        { providers: [LastGateway] },
        {},
        { shutdownTimeout: 500 },
      );

      const slow = await openSlow(sut.port);

      sut.app.get(LastGateway).say();

      // When
      const closed = sut.app.close();

      await Bun.sleep(100);

      const { status } = await fetch(`http://127.0.0.1:${sut.port}/`);

      await closed;
      slow.end();

      // Then
      expect(status).toBe(503);
    });

    it('serves the application on when only a gateway closes, and leaves it its time', async () => {
      // Given
      const isAsked = Promise.withResolvers<void>();

      @Controller()
      class SlowController {
        @Get()
        public async wait(): Promise<string> {
          isAsked.resolve();
          await Bun.sleep(100);

          return 'done';
        }
      }

      const sut = await TestingSockets.start(
        { providers: [LastGateway], controllers: [SlowController] },
        {},
        { shutdownTimeout: 300 },
      );

      const slow = await openSlow(sut.port);
      const { server } = sut.app.get(LastGateway);

      sut.app.get(LastGateway).say();

      // When
      await Reflect.get(sut.app, 'config').getIoAdapter().close(server);
      slow.end();

      const answer = fetch(`http://127.0.0.1:${sut.port}/`);

      await isAsked.promise;
      await sut.app.close();

      // Then
      expect(await (await answer).text()).toBe('done');
    });

    it('gives a port of its own no time beyond that of the application', async () => {
      // Given
      const port = await Loopback.findFreePort();
      const isAsked = Promise.withResolvers<void>();

      @WebSocketGateway(port, {
        allowRequest: (): void => {
          isAsked.resolve();
        },
      })
      class PendingGateway {}

      const sut = await TestingSockets.start(
        { providers: [PendingGateway] },
        {},
        { shutdownTimeout: 300 },
      );

      const answer = Promise.allSettled([
        fetch(`http://127.0.0.1:${port}/socket.io/?EIO=4&transport=polling`),
      ]);

      await isAsked.promise;

      const startedAt = performance.now();

      // When
      await sut.app.close();

      // Then
      expect(performance.now() - startedAt).toBeWithin(290, 2000);
      await answer;
    });

    it('refuses nobody any more once the application listens again', async () => {
      // Given
      const sut = await TestingSockets.start(
        { providers: [LastGateway] },
        {},
        { shutdownTimeout: 100 },
      );

      const slow = await openSlow(sut.port);

      sut.app.get(LastGateway).say();
      await sut.app.close();
      slow.end();

      // When
      await sut.app.listen(0, '127.0.0.1');

      const { statusCode } = await sut.app.inject('/none');

      // Then
      expect(statusCode).toBe(404);
      await sut.app.close();
    });

    it('waits once for clients and requests together', async () => {
      // Given
      const isAsked = Promise.withResolvers<void>();

      @Controller()
      class EndlessController {
        @Get()
        public wait(): Promise<never> {
          isAsked.resolve();

          return new Promise(() => undefined);
        }
      }

      const sut = await TestingSockets.start(
        { providers: [LastGateway], controllers: [EndlessController] },
        {},
        { shutdownTimeout: 500 },
      );

      const slow = await openSlow(sut.port);
      const answer = Promise.allSettled([fetch(`http://127.0.0.1:${sut.port}/`)]);

      await isAsked.promise;
      sut.app.get(LastGateway).say();

      const startedAt = performance.now();

      // When
      await sut.app.close();

      // Then
      const took = performance.now() - startedAt;

      slow.end();
      await answer;
      expect(took).toBeWithin(490, 950);
    });

    it('waits for one that reads nothing no longer than shutdownTimeout', async () => {
      // Given
      const sut = await TestingSockets.start(
        { providers: [LastGateway] },
        {},
        { shutdownTimeout: 300 },
      );

      const slow = await openSlow(sut.port);

      sut.app.get(LastGateway).say();

      const startedAt = performance.now();

      // When
      await sut.app.close();

      // Then
      const took = performance.now() - startedAt;

      slow.end();
      expect(took).toBeWithin(290, 2000);
    });
  });

  describe('for a handler that sends the next message on "drain"', () => {
    const outcome = { isDoubled: false, sent: 0, turns: 0, isWritable: true, isConnected: false };
    const context = new AsyncLocalStorage<string>();
    const stores = new Set<unknown>();

    @WebSocketGateway()
    class PacedGateway {
      @SubscribeMessage('slow')
      public join(client: Socket): number {
        this.feed(client, 40, 'a'.repeat(2e5));

        return 1;
      }

      @SubscribeMessage('binary')
      public sendBinary(client: Socket): void {
        let left = 50;

        const next = (): void => {
          if (left-- === 0) return;

          client.conn.once('drain', next);
          client.emit('data', { text: 'a', bytes: Buffer.alloc(1000) });
        };

        next();
      }

      @SubscribeMessage('pump')
      public pump(client: Socket): void {
        let sent = 0;
        let turns = 0;

        const send = (): void => {
          turns++;

          while (Reflect.get(client.conn.transport, 'writable') && sent < 100) {
            sent++;
            context.run('the handler', () => client.emit('data', sent));
          }

          stores.add(context.getStore());
          if (sent === 100) client.conn.removeListener('drain', send);
          outcome.turns = turns;
        };

        client.conn.on('drain', send);
        context.run('the handler', send);
      }

      @SubscribeMessage('later')
      public async waitLater(client: Socket, size: number): Promise<void> {
        for (let round = 0; round < 20; round++) {
          client.emit('data', Buffer.alloc(size));

          // oxlint-disable-next-line no-await-in-loop -- one after the other
          await new Promise<void>((resolve) => {
            client.conn.once('drain', resolve);
          });

          outcome.sent = round + 1;
          outcome.isWritable &&= Reflect.get(client.conn.transport, 'writable');
        }
      }

      @SubscribeMessage('load')
      public async sendLoaded(client: Socket): Promise<void> {
        outcome.sent = 0;
        outcome.turns = 0;
        stores.clear();

        let isLoading = false;

        await Bun.sleep(5);

        const next = (): void => {
          stores.add(context.getStore());
          if (++outcome.turns > 5) return;

          client.conn.once('drain', next);

          // As from a database: "drain" of earlier writes must not start a second one meanwhile
          outcome.isDoubled ||= isLoading;
          isLoading = true;

          setTimeout(() => {
            isLoading = false;
            context.run('the handler', () => client.emit('data', ++outcome.sent));
          }, 5);
        };

        context.run('the handler', next);
      }

      @SubscribeMessage('crowd')
      public sendInCrowd(client: Socket): void {
        const text = 'a'.repeat(1e5);

        outcome.sent = 0;

        const send = (): void => {
          while (Reflect.get(client.conn.transport, 'writable') && outcome.sent < 50) {
            outcome.sent++;
            client.emit('data', text);
          }
        };

        client.conn.on('drain', send);
        send();

        // Of others, in the same turn
        for (let count = 0; count < 20; count++) client.nsp.emit('news', text);
      }

      @SubscribeMessage('many')
      public sendMany(client: Socket): void {
        this.feed(client, 20_000, 'x');
      }

      private feed(client: Socket, count: number, text: string): void {
        outcome.sent = 0;

        const next = (): void => {
          outcome.isConnected = client.connected;

          if (outcome.sent === count) return;

          outcome.sent++;
          client.conn.once('drain', next);
          client.emit('data', text);
          outcome.isWritable = Reflect.get(client.conn.transport, 'writable');
        };

        setImmediate(next);
      }
    }

    let sut: TestingSockets;

    beforeEach(async () => {
      sut = await TestingSockets.start(
        { providers: [PacedGateway] },
        { maxSendBufferSize: 2e6, stalledBufferSize: 1e6 },
      );
    });

    afterEach(async () => {
      await sut.close();
    });

    it('waits for a client that reads slowly', async () => {
      // Given
      const slow = await openSlow(sut.port);

      await Bun.sleep(100);

      const before = { ...outcome };

      // When
      slow.resume();
      await TestingSockets.until(() => outcome.sent === 40);

      // Then
      expect(before.sent).toBeLessThan(40);
      expect(before.isWritable).toBe(false);
      expect(outcome.isConnected).toBe(true);
      slow.end();
    });

    it('keeps the parts of binary messages together', async () => {
      // Given
      const client = await sut.open('/', { transports: ['websocket'] });
      const received: unknown[] = [];

      client.on('data', (data) => received.push(data));

      // When
      client.emit('binary');
      await TestingSockets.until(() => received.length === 50 || !client.connected);

      // Then
      expect(client.connected).toBe(true);
      expect(received[49]).toEqual({ text: 'a', bytes: Buffer.alloc(1000) });
    });

    it('is asked again for each part while it sends as long as it may, in its own context', async () => {
      // Given
      const client = await sut.open('/', { transports: ['websocket'] });
      const received: unknown[] = [];

      client.on('data', (data) => received.push(data));

      // When
      client.emit('pump');
      await TestingSockets.until(() => received.length === 100);

      // Then
      expect(received).toEqual(Array.from({ length: 100 }, (_item, index) => index + 1));
      expect(outcome.turns).toBe(100);
      expect([...stores]).toEqual(['the handler']);
    });

    it.each([1000, 2e6])(
      'tells one that listens only after a binary message of %d',
      async (size) => {
        // Given
        const client = await sut.open('/', { transports: ['websocket'] });
        let received = 0;

        client.on('data', () => received++);
        Object.assign(outcome, { sent: 0, isWritable: true });

        // When
        client.emit('later', size);
        await TestingSockets.until(() => received === 20 && outcome.sent === 20);

        // Then
        expect(outcome.isWritable).toBe(true);
      },
    );

    it('comes only for what is sent after somebody has begun to listen', async () => {
      // Given
      const client = await sut.open('/', { transports: ['websocket'] });
      const received: unknown[] = [];

      client.on('data', (data) => received.push(data));
      outcome.turns = 0;

      // When
      client.emit('load');
      await TestingSockets.until(() => outcome.turns > 5);
      await Bun.sleep(20);

      // Then
      expect(received).toEqual([1, 2, 3, 4, 5]);
      expect(outcome.isDoubled).toBe(false);
      expect([...stores]).toEqual(['the handler']);
    });

    it('goes on when others have sent to the client meanwhile', async () => {
      // Given
      const client = await sut.open('/', { transports: ['websocket'] });
      let received = 0;

      client.on('data', () => received++);

      // When
      client.emit('crowd');
      await TestingSockets.until(() => received === 50 || !client.connected);

      // Then
      expect(client.connected).toBe(true);
    });

    it('sends any number to one that reads', async () => {
      // Given
      const client = await sut.open('/', { transports: ['websocket'] });
      let received = 0;

      client.on('data', () => received++);

      // When
      client.emit('many');
      await TestingSockets.until(() => received === 20_000);

      // Then
      expect(client.connected).toBe(true);
    });
  });

  it('drops a client that does not read, and only that one', async () => {
    // Given
    const reasons: string[] = [];

    @WebSocketGateway()
    class FloodGateway implements OnGatewayConnection {
      @WebSocketServer()
      private readonly server!: Server;

      public handleConnection(client: Socket): void {
        client.on('disconnect', (reason) => reasons.push(reason));
      }

      @SubscribeMessage('flood')
      public flood(): number {
        for (let sent = 0; sent < 200; sent += 1) {
          this.server.to('slow').emit('data', 'a'.repeat(1e5));
        }

        return 1;
      }

      @SubscribeMessage('slow')
      public async join(client: Socket): Promise<number> {
        await client.join('slow');

        return 1;
      }
    }

    const sut = await TestingSockets.start(
      { providers: [FloodGateway] },
      { maxSendBufferSize: 1e6 },
    );

    const good = await sut.open('/', { transports: ['websocket'] });

    const slow = await openSlow(sut.port);

    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    // When
    expect(await good.emitWithAck('flood')).toBe(1);
    await TestingSockets.until(() => reasons.length > 0);

    // Then
    expect(reasons).toEqual(['transport close']);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
    expect(await good.emitWithAck('slow')).toBe(1);

    slow.end();
    await sut.close();
  });
});
