import { AsyncLocalStorage } from 'node:async_hooks';
import { once } from 'node:events';

import { Logger } from '@nestjs/common';
import type { BeforeApplicationShutdown } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { OnGatewayConnection, OnGatewayDisconnect } from '@nestjs/websockets';

import { Observable } from 'rxjs';

import type { BunHttpRequest } from '@nestjs-bun/platform';

import type { BunWsAdapterOptions, BunWsClient, BunWsServer } from '../src/index.ts';
import { TestingClient } from '../src/testing/testing-client.ts';
import { TestingGateways } from '../src/testing/testing-gateways.ts';

const mebibyte = 2 ** 20;

const waitUntil = async (isDone: () => boolean): Promise<void> => {
  const deadline = performance.now() + 15_000;

  while (!isDone()) {
    if (performance.now() > deadline) throw new RangeError(`Not in time: ${isDone.toString()}`);

    // oxlint-disable-next-line no-await-in-loop -- looks again after a pause
    await Bun.sleep(1);
  }
};

const buildText = (length: number): string =>
  JSON.stringify({ event: 'join', data: 'x'.repeat(length - 26) });

@WebSocketGateway()
class RoomGateway implements OnGatewayConnection, OnGatewayDisconnect {
  public static last: BunWsClient | undefined;
  public static left: unknown[] = [];
  public static running = 0;
  public static mostRunning = 0;
  public static release = Promise.withResolvers<void>();

  @WebSocketServer()
  public server!: BunWsServer;

  public handleConnection(client: BunWsClient): void {
    RoomGateway.last = client;
  }

  public handleDisconnect(client: BunWsClient, code?: unknown): void {
    RoomGateway.left.push(code, client.readyState);
  }

  @SubscribeMessage('join')
  public join(@ConnectedSocket() client: BunWsClient, @MessageBody() room: string): object {
    client.subscribe(room);

    return { event: 'joined', data: room };
  }

  @SubscribeMessage('tell')
  public tell(@MessageBody() room: string): void {
    this.server.publish(room, { event: 'told', data: room });
  }

  @SubscribeMessage('tellOthers')
  public tellOthers(@ConnectedSocket() client: BunWsClient, @MessageBody() room: string): void {
    client.publish(room, { event: 'told', data: room });
  }

  @SubscribeMessage('all')
  public tellAll(): void {
    this.server.broadcast({ event: 'all', data: this.server.clients.size });
  }

  @SubscribeMessage('leave')
  public async leave(@ConnectedSocket() client: BunWsClient): Promise<void> {
    RoomGateway.running++;
    await Bun.sleep(5);
    client.close();
  }

  @SubscribeMessage('next')
  public waitForNext(@ConnectedSocket() client: BunWsClient): Promise<object> {
    return new Promise((resolve) => {
      client.once('message', (data) => {
        resolve({ event: 'next', data: String(data) });
      });
    });
  }

  @SubscribeMessage('large')
  public sendLarge(): object {
    return { event: 'large', data: 'x'.repeat(mebibyte) };
  }

  @SubscribeMessage('sent')
  public sendAnswer(@ConnectedSocket() client: BunWsClient): void {
    client.send('x'.repeat(mebibyte));
  }

  @SubscribeMessage('wait')
  public async wait(): Promise<object> {
    RoomGateway.running++;
    RoomGateway.mostRunning = Math.max(RoomGateway.mostRunning, RoomGateway.running);
    await RoomGateway.release.promise;
    RoomGateway.running--;

    return { event: 'waited', data: null };
  }
}

@WebSocketGateway({ path: '/small', maxPayload: 100 })
class SmallGateway {
  @WebSocketServer()
  public server!: BunWsServer;

  @SubscribeMessage('size')
  public measure(@MessageBody() text: string): object {
    return { event: 'size', data: text.length };
  }

  @SubscribeMessage('join')
  public join(@ConnectedSocket() client: BunWsClient, @MessageBody() room: string): object {
    client.subscribe(room);

    return { event: 'joined', data: room };
  }
}

describe('BunWsServer and its clients', () => {
  let sut: TestingGateways;

  const start = async (options: BunWsAdapterOptions = {}): Promise<void> => {
    sut = await TestingGateways.start({ providers: [RoomGateway, SmallGateway] }, options);
  };

  const open = (path?: string): Promise<TestingClient> => TestingClient.open(sut.buildUrl(path));

  beforeEach(() => {
    RoomGateway.left = [];
    RoomGateway.running = 0;
    RoomGateway.mostRunning = 0;
    RoomGateway.release = Promise.withResolvers();
  });

  afterEach(async () => {
    RoomGateway.release.resolve();
    await sut.app.close();
  });

  it('sends a broadcast to the clients of its own path only', async () => {
    // Given
    await start();

    const clients = await Promise.all([open(), open()]);
    const stranger = await open('/small');

    // When
    clients[0].send('all');

    // Then
    for (const client of clients) {
      // oxlint-disable-next-line no-await-in-loop -- one client after the other
      expect(await client.take(1)).toEqual([{ event: 'all', data: 2 }]);
    }

    stranger.send('size', 'abc');
    expect(await stranger.take(1)).toEqual([{ event: 'size', data: 3 }]);
  });

  it('publishes to the clients of a topic, and keeps the topics of paths apart', async () => {
    // Given
    await start();

    const [member, sender, guest] = await Promise.all([open(), open(), open('/small')]);

    for (const client of [member, sender, guest]) {
      client.send('join', 'news');
      // oxlint-disable-next-line no-await-in-loop -- one client after the other
      await client.take(1);
    }

    // When
    sender.send('tell', 'news');
    sender.send('tellOthers', 'news');
    sender.send('tell', 'empty');
    sender.send('join', 'end');

    // Then
    expect(await member.take(2)).toEqual([
      { event: 'told', data: 'news' },
      { event: 'told', data: 'news' },
    ]);

    expect(await sender.take(2)).toEqual([
      { event: 'told', data: 'news' },
      { event: 'joined', data: 'end' },
    ]);

    guest.send('size', '');
    expect(await guest.take(1)).toEqual([{ event: 'size', data: 0 }]);
  });

  it('tells the gateway who has left, and forgets them', async () => {
    // Given
    await start();

    const client = await open();
    const { server } = sut.app.get(RoomGateway);

    expect(server.clients.size).toBe(1);

    // When
    client.socket.close(4001, 'bye');
    await client.closed;
    await Bun.sleep(5);

    // Then
    expect(server.clients.size).toBe(0);
    expect(RoomGateway.left).toEqual([4001, 3]);
  });

  it.each([
    ['text as text', 'hi', {}, 'hi'],
    ['bytes as bytes', Buffer.from('hi'), {}, Buffer.from('hi')],
    ['bytes as text', Buffer.from('hi'), { binary: false }, 'hi'],
    ['a buffer as text', new TextEncoder().encode('hi').buffer, { binary: false }, 'hi'],
    ['an event as JSON', { event: 'a', data: 1 }, {}, '{"event":"a","data":1}'],
    ['text as bytes', 'hi', { binary: true }, Buffer.from('hi')],
  ])('sends %s', async (_name, message, options, expected) => {
    // Given
    await start();

    const client = await open();

    client.socket.binaryType = 'nodebuffer';

    const received = new Promise((resolve) => {
      client.socket.addEventListener('message', ({ data }) => {
        resolve(data);
      });
    });

    const callback = jest.fn();

    // When
    RoomGateway.last?.send(message, options, callback);

    // Then
    expect(await received).toEqual(expected);
    expect(callback.mock.calls).toEqual([[]]);
  });

  it('tells the callback of a send that the client has left', async () => {
    // Given
    await start();

    const client = await open();
    const callback = jest.fn();

    client.socket.close();
    await client.closed;
    await Bun.sleep(5);

    // When
    RoomGateway.last?.send('late', callback);

    // Then
    expect(callback).not.toHaveBeenCalled();
    await Bun.sleep(5);
    expect(callback.mock.calls).toEqual([[expect.objectContaining({ name: 'SocketClosedError' })]]);
  });

  it('takes a message that waits for sent when the server itself closes the client after it', async () => {
    // Given
    await start();

    const client = await open();
    const size = 8 * mebibyte;
    const callback = jest.fn();

    const received = new Promise<number>((resolve) => {
      client.socket.addEventListener('message', ({ data }) => {
        resolve(String(data).length);
      });
    });

    // When
    RoomGateway.last?.once('close', () => {
      callback('closed');
    });

    RoomGateway.last?.send('x'.repeat(size), callback);
    RoomGateway.last?.close(1000, 'done');

    // Then
    expect(callback).not.toHaveBeenCalled();
    expect(await received).toBe(size);
    await client.closed;
    expect(callback.mock.calls).toEqual([[], ['closed']]);
  });

  it('sends the headers that listeners of "headers" add to the handshake', async () => {
    // Given
    await start();

    const { server } = sut.app.get(RoomGateway);
    const seen: string[] = [];

    server.on('headers', (lines: string[], { url }: BunHttpRequest) => {
      seen.push(...lines);
      lines.push('Set-Cookie: a=1; Path=/', 'Set-Cookie: b=2', `X-Url: ${url}`);
    });

    // When
    const { status, headers } = await fetch(sut.buildUrl().replace('ws:', 'http:'), {
      headers: {
        connection: 'Upgrade',
        upgrade: 'websocket',
        'sec-websocket-version': '13',
        'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
      },
    });

    // Then
    expect(status).toBe(101);
    expect(headers.getSetCookie()).toEqual(['a=1; Path=/', 'b=2']);
    expect(headers.get('x-url')).toBe('/');
    expect(seen).toContain(`Sec-WebSocket-Accept: ${headers.get('sec-websocket-accept')}`);
  });

  it.each<[string, (lines: string[]) => void, string | null]>([
    ['reads the chosen protocol', (): void => undefined, 'chat'],
    [
      'changes it',
      (lines): void => {
        lines.splice(-1, 1, 'Sec-WebSocket-Protocol: other');
      },
      'other',
    ],
  ])('lets a listener of "headers" that %s', async (_what, change, expected) => {
    // Given
    await start();

    const seen: (string | undefined)[] = [];

    sut.app.get(RoomGateway).server.on('headers', (lines: string[]) => {
      seen.push(lines.at(-1));
      change(lines);
    });

    // When
    const { headers } = await fetch(sut.buildUrl().replace('ws:', 'http:'), {
      headers: {
        connection: 'Upgrade',
        upgrade: 'websocket',
        'sec-websocket-version': '13',
        'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
        'sec-websocket-protocol': 'chat',
      },
    });

    // Then
    expect(seen).toEqual(['Sec-WebSocket-Protocol: chat']);
    expect(headers.get('sec-websocket-protocol')).toBe(expected);
  });

  it('calls back in the order of the messages, before the close, each in its own context', async () => {
    // Given
    await start();

    const context = new AsyncLocalStorage<string>();
    const client = await open();
    const { last } = RoomGateway;
    const seen: unknown[] = [];

    const send = (name: string, text: string): void => {
      context.run(name, () => {
        last?.send(text, () => seen.push([name, context.getStore()]));
      });
    };

    last?.once('close', () => seen.push('close'));

    // When
    send('first', 'small');
    send('second', 'small');
    send('third', 'x'.repeat(8 * mebibyte));
    last?.close();
    await client.closed;

    // Then
    expect(seen).toEqual([['first', 'first'], ['second', 'second'], ['third', 'third'], 'close']);
  });

  it('sends with null for no options, as "ws" does', async () => {
    // Given
    await start();

    const client = await open();

    const received = new Promise((resolve) => {
      client.socket.addEventListener('message', ({ data }) => {
        resolve(data);
      });
    });

    // When
    const send: unknown = RoomGateway.last?.send.bind(RoomGateway.last);

    // JavaScript code may, as the types of "ws" do not
    Reflect.apply(Object(send), undefined, ['hi', null]);

    // Then
    expect(await received).toBe('hi');
  });

  it('gives the messages, pings and pongs of a client as events', async () => {
    // Given
    await start();

    const client = await open();
    const seen: unknown[] = [];

    for (const event of ['message', 'ping', 'pong']) {
      RoomGateway.last?.on(event, (...args) => seen.push([event, ...args]));
    }

    // When
    client.socket.send('text');
    client.socket.send(Buffer.from('bytes'));
    client.socket.ping('a');
    RoomGateway.last?.ping('b');
    await Bun.sleep(20);

    // Then
    expect(seen).toEqual([
      ['message', Buffer.from('text'), false],
      ['message', Buffer.from('bytes'), true],
      ['ping', Buffer.from('a')],
      ['pong', Buffer.from('b')],
    ]);
  });

  it('leaves a topic, and answers a ping by hand', async () => {
    // Given
    await start();

    const client = await open();
    const { server } = sut.app.get(RoomGateway);
    const pong = Promise.withResolvers<unknown>();

    client.socket.addEventListener('pong', ({ data }) => {
      pong.resolve(data);
    });

    client.send('join', 'news');
    await client.take(1);
    expect(RoomGateway.last?.isSubscribed('news')).toBe(true);

    // When
    RoomGateway.last?.unsubscribe('news');
    server.publish('news', 'nobody hears this');
    RoomGateway.last?.pong('p');
    RoomGateway.last?.send('{"event":"end"}');

    // Then
    expect(RoomGateway.last?.isSubscribed('news')).toBe(false);
    expect(await client.take(1)).toEqual([{ event: 'end' }]);
    expect(String(await pong.promise)).toBe('p');
  });

  it('ignores what a messageParser of the application throws at or skips', async () => {
    // Given
    await start({
      messageParser: (message) => {
        if (message === 'skip') return undefined;
        if (message === 'fail') throw new TypeError('no such format');

        return { event: 'join', data: String(message) };
      },
    });

    const client = await open();

    // When
    for (const message of ['skip', 'fail', 'room']) client.socket.send(message);

    // Then
    expect(await client.take(1)).toEqual([{ event: 'joined', data: 'room' }]);
  });

  it('drops a client when a connection listener of the application fails', async () => {
    // Given
    await start();

    sut.app.get(RoomGateway).server.on('connection', () => {
      throw new TypeError('boom');
    });

    // When
    const client = await open();

    // Then
    expect((await client.closed).code).toBe(1006);
  });

  it('keeps the server alive when a listener of the application fails', async () => {
    // Given
    await start();

    const client = await open();

    RoomGateway.last?.on('message', () => {
      throw new TypeError('boom');
    });

    // When
    client.send('join', 'a');
    client.send('join', 'b');

    // Then
    expect(await client.take(2)).toHaveLength(2);
  });

  it.each([
    ['/', mebibyte],
    ['/small', 100],
  ])('drops a client that sends more than maxPayload on %s', async (path, size) => {
    // Given
    await start();

    const client = await open(path);

    // When
    client.socket.send(buildText(size));
    expect(await client.take(1)).toHaveLength(1);
    client.socket.send(buildText(size + 2));

    // Then
    expect((await client.closed).code).toBe(1009);
  });

  it('counts the bytes of a message, not its characters', async () => {
    // Given
    await start();

    const client = await open('/small');

    // When
    client.send('size', '\u20ac'.repeat(30));

    // Then
    expect((await client.closed).code).toBe(1009);
  });

  it('handles no more than maxConcurrentMessages at once, and loses none', async () => {
    // Given
    await start({ maxConcurrentMessages: 3 });

    const client = await open();

    // When
    for (let count = 0; count < 50; count++) client.send('wait');

    await Bun.sleep(20);

    // Then
    expect(RoomGateway.running).toBe(3);
    expect(RoomGateway.last?.isPaused).toBe(true);
    RoomGateway.release.resolve();
    expect(await client.take(50)).toHaveLength(50);
    expect(RoomGateway.mostRunning).toBe(3);
    expect(RoomGateway.last?.isPaused).toBe(false);
  });

  it('handles no waiting message of a client that a handler has closed', async () => {
    // Given
    await start({ maxConcurrentMessages: 1 });

    const client = await open();

    // When
    for (let count = 0; count < 3; count++) client.send('leave');

    await client.closed;
    await Bun.sleep(20);

    // Then
    expect(RoomGateway.running).toBe(1);
  });

  it('drops a client that does not read, once maxSendBufferSize waits for it', async () => {
    // Given
    await start({ maxSendBufferSize: 4 * mebibyte });

    const stalled = await TestingClient.openStalled(sut.port);
    const { server } = sut.app.get(RoomGateway);
    const part = 'x'.repeat(mebibyte / 2);

    // When
    for (let count = 0; count < 4; count++) server.broadcast(part);

    await Bun.sleep(5);
    expect(server.clients.size).toBe(1);

    const isDropped = Promise.withResolvers<void>();

    RoomGateway.last?.once('close', isDropped.resolve);

    // As many as it takes: the system holds more or less of them itself
    for (let count = 0; count < 200 && server.clients.size > 0; count++) server.broadcast(part);

    await isDropped.promise;

    // Then
    expect(server.clients.size).toBe(0);
    stalled.destroy();
  });

  it('drops a client that has stopped reading, but none that reads slowly', async () => {
    // Given
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    await start({ stalledBufferSize: mebibyte, stalledTimeout: 1000 });

    const { server } = sut.app.get(RoomGateway);
    const stalled = await TestingClient.openStalled(sut.port);
    const slow = await TestingClient.openStalled(sut.port);
    const isDropped = Promise.withResolvers<void>();
    const [first] = server.clients;

    first?.once('close', isDropped.resolve);

    const reading = setInterval(() => slow.read(300_000) ?? slow.read(), 20);

    // On Linux Bun tells hardly anything of a client that is sent to all the time
    const telling = setInterval(() => {
      server.broadcast('a little more');
    }, 10);

    // When
    for (let count = 0; count < 40; count++) server.broadcast('x'.repeat(mebibyte));

    await isDropped.promise;

    // Then
    expect(server.clients.size).toBe(1);
    expect(warn).toHaveBeenCalledTimes(1);
    clearInterval(reading);
    clearInterval(telling);
    warn.mockRestore();
    stalled.destroy();
    slow.destroy();
  });

  it('sends more at once than a client can read at once', async () => {
    // Given
    await start();

    const client = await open();
    const isDone = Promise.withResolvers<void>();
    let received = 0;

    client.socket.addEventListener('message', () => {
      received += 1;

      if (received === 24) isDone.resolve();
    });

    // When
    for (let sent = 0; sent < 24; sent += 1) RoomGateway.last?.send('x'.repeat(mebibyte));

    await isDone.promise;

    // Then
    expect(received).toBe(24);
  });

  it('tells of a client that it closes only after the call', async () => {
    // Given
    await start();
    await open();

    const { last } = RoomGateway;
    const isClosed = Promise.withResolvers<unknown>();

    // When
    last?.close(4000);
    last?.once('close', isClosed.resolve);

    // Then
    expect(await isClosed.promise).toBe(4000);
  });

  it('gives a listener that a handler adds only the next message', async () => {
    // Given
    await start();

    const client = await open();

    const answer = new Promise((resolve) => {
      client.socket.addEventListener('message', ({ data }) => {
        resolve(JSON.parse(String(data)));
      });
    });

    // When
    client.socket.send('{"event":"next"}');
    client.socket.send('second');

    // Then
    expect(await answer).toEqual({ event: 'next', data: 'second' });
  });

  it('refuses to send a Blob, which would go out as "{}"', async () => {
    // Given
    await start();
    await open();

    // Then
    expect(() => RoomGateway.last?.send(Object(new Blob(['x'])))).toThrow('blob.bytes()');
  });

  it('refuses a reason to close that does not fit', async () => {
    // Given
    await start();
    await open();

    // Then: 62 letters of two bytes each
    expect(() => RoomGateway.last?.close(1000, 'ї'.repeat(62))).toThrow('123 bytes');
    expect(RoomGateway.last?.readyState).toBe(1);
  });

  it('tells the callback of a send that Bun has dropped the message', async () => {
    // Given
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    await start({ maxSendBufferSize: mebibyte });

    const stalled = await TestingClient.openStalled(sut.port);
    const results: unknown[] = [];
    const { promise: closed, resolve } = Promise.withResolvers<unknown>();

    RoomGateway.last?.once('close', resolve);

    // When
    for (let count = 0; count < 20; count++) {
      RoomGateway.last?.send('x'.repeat(mebibyte), (error) => results.push(error?.name));
    }

    RoomGateway.last?.send('', (error) => results.push(error?.name));

    await closed;
    await Bun.sleep(5);

    // Then: also those that still waited for the client to read
    expect(results).toHaveLength(21);
    expect(results.filter((name) => name === 'SocketClosedError').length).toBeGreaterThan(18);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
    stalled.destroy();
  });

  it('calls every callback and handleDisconnect() also when a callback throws', async () => {
    // Given
    const errors = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    await start();

    const stalled = await TestingClient.openStalled(sut.port);
    const { promise: closed, resolve } = Promise.withResolvers<unknown>();
    const client = RoomGateway.last;

    const callback = jest.fn(() => {
      throw new TypeError('on purpose');
    });

    client?.once('close', resolve);

    for (let count = 0; count < 3; count++) client?.send('x'.repeat(4 * mebibyte), callback);

    // When
    stalled.destroy();
    await closed;
    await Bun.sleep(5);

    // Then
    expect(callback).toHaveBeenCalledTimes(3);
    expect(errors).toHaveBeenCalledTimes(3);
    errors.mockRestore();
  });

  it('fails the callbacks that wait before it tells that the client has left', async () => {
    // Given
    await start();

    const stalled = await TestingClient.openStalled(sut.port);
    const { last } = RoomGateway;
    const seen: unknown[] = [];

    const isClosed = new Promise((resolve) => {
      last?.once('close', () => {
        seen.push('close');
        resolve(null);
      });
    });

    for (const index of [0, 1, 2]) {
      last?.send('x'.repeat(4 * mebibyte), () => seen.push(index));
    }

    await Bun.sleep(5);

    // When
    last?.terminate();
    await isClosed;

    // Then
    expect(seen).toEqual([0, 1, 2, 'close']);
    stalled.destroy();
  });

  it('calls back only once a slow client has read the message', async () => {
    // Given
    await start();

    const stalled = await TestingClient.openStalled(sut.port);
    const { promise, resolve } = Promise.withResolvers<unknown[]>();

    const callback = jest.fn((...results: unknown[]) => {
      resolve(results);
    });

    // When
    RoomGateway.last?.send('x'.repeat(8 * mebibyte), callback);
    await Bun.sleep(20);

    const callsBefore = callback.mock.calls.length;

    stalled.resume();

    // Then
    expect(callsBefore).toBe(0);
    expect(await promise).toEqual([]);
    stalled.destroy();
  });

  it('lets a callback send the next message, however many there are', async () => {
    // Given
    await start();

    const client = await open();
    const done = Promise.withResolvers<number>();
    const count = 20_000;

    const sendNext = (sent: number): void => {
      if (sent === count) done.resolve(sent);
      else {
        RoomGateway.last?.send('1', () => {
          sendNext(sent + 1);
        });
      }
    };

    // When
    sendNext(0);

    // Then
    expect(await done.promise).toBe(count);
    expect(await client.take(count)).toHaveLength(count);
  });

  it('calls back for what a client has read while more still waits for it', async () => {
    // Given
    await start();

    const slow = await TestingClient.openStalled(sut.port);
    const { last } = RoomGateway;
    const [count, header] = [12, 14];
    const waiting: number[] = [];
    const contexts = new Set<unknown>();
    const storage = new AsyncLocalStorage<string>();
    const done = Promise.withResolvers<void>();

    storage.run('handler', () => {
      for (let index = 0; index < count; index++) {
        last?.send('x'.repeat(mebibyte), () => {
          contexts.add(storage.getStore());
          waiting.push(last.bufferedAmount);
          if (waiting.length === count) done.resolve();
        });
      }
    });

    // When
    slow.resume();
    await done.promise;

    // Then: never before its own message has left, but also not only once nothing waits
    const early = waiting.filter(
      (bytes, index) => bytes > (count - 1 - index) * (mebibyte + header),
    );

    expect(early).toEqual([]);
    expect(waiting.filter((bytes) => bytes > 0).length).toBeGreaterThan(count / 2);
    expect([...contexts]).toEqual(['handler']);
    slow.destroy();
  });

  it.each<[string, (client: BunWsClient) => void]>([
    [
      'close()',
      (client): void => {
        client.close(4000, 'kicked');
      },
    ],
    [
      'terminate()',
      (client): void => {
        client.terminate();
      },
    ],
  ])('tells of a client closed by %s outside of the context of who did it', async (_how, kick) => {
    // Given
    const context = new AsyncLocalStorage<string>();
    const seen: Record<string, unknown> = {};
    const isTold = Promise.withResolvers<void>();

    @WebSocketGateway()
    class KickedGateway implements OnGatewayConnection, OnGatewayDisconnect {
      public handleConnection(client: BunWsClient): void {
        RoomGateway.last = client;
      }

      public handleDisconnect(): void {
        seen['disconnect'] = context.getStore() ?? 'none';
        isTold.resolve();
      }

      @SubscribeMessage('feed')
      public feed(): Observable<unknown> {
        return new Observable((subscriber) => {
          subscriber.next({ event: 'feed' });

          return () => {
            seen['teardown'] = context.getStore() ?? 'none';
          };
        });
      }
    }

    sut = await TestingGateways.start({ providers: [KickedGateway] });

    const client = await open();

    client.send('feed');
    await client.take(1);

    // When
    context.run('another client', () => {
      if (RoomGateway.last !== undefined) kick(RoomGateway.last);
    });

    // Then
    await isTold.promise;
    expect(seen).toEqual({ teardown: 'none', disconnect: 'none' });
  });

  it('tells the log of a dropped client without the context of the first one', async () => {
    // Given
    const context = new AsyncLocalStorage<string>();
    const isDropped = Promise.withResolvers<unknown>();

    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {
      isDropped.resolve(context.getStore() ?? 'none');
    });

    @WebSocketGateway({
      handleProtocols: () => {
        context.enterWith('a client');

        return 'a';
      },
    })
    class FloodGateway {
      @WebSocketServer()
      public server!: BunWsServer;
    }

    sut = await TestingGateways.start(
      { providers: [FloodGateway] },
      { stalledBufferSize: 1e5, stalledTimeout: 1000 },
    );

    await TestingClient.open(sut.buildUrl(), { protocols: ['a'] });

    const stalled = await TestingClient.openStalled(sut.port);

    // When
    sut.app.get(FloodGateway).server.broadcast('x'.repeat(2 ** 24));

    // Then
    expect(await isDropped.promise).toBe('none');
    warn.mockRestore();
    stalled.destroy();
  });

  it('hands over messages without the context of who closes the application', async () => {
    // Given
    const context = new AsyncLocalStorage<string>();
    const isLeaving = Promise.withResolvers<void>();
    const mayLeave = Promise.withResolvers<void>();

    @WebSocketGateway()
    class AskedGateway implements BeforeApplicationShutdown {
      public async beforeApplicationShutdown(): Promise<void> {
        isLeaving.resolve();
        await mayLeave.promise;
      }

      @SubscribeMessage('ask')
      public answer(): object {
        return { event: 'store', data: context.getStore() ?? 'none' };
      }
    }

    sut = await context.run('the start', () =>
      TestingGateways.start({ providers: [AskedGateway] }, {}, { return503OnClosing: true }),
    );

    const client = await open();

    // When
    const closed = context.run('an admin', () => sut.app.close());

    await isLeaving.promise;
    client.send('ask');

    const answers = await client.take(1);

    mayLeave.resolve();
    await closed;

    // Then
    expect(answers).toEqual([{ event: 'store', data: 'the start' }]);
  });

  it('calls back in the context of the handler, and never within a send()', async () => {
    // Given
    await start({ maxSendBufferSize: 4 * mebibyte });

    const stalled = await TestingClient.openStalled(sut.port);
    const storage = new AsyncLocalStorage<string>();
    const seen: unknown[] = [];
    const { last } = RoomGateway;
    let isSending = false;

    const isClosed = new Promise((resolve) => {
      last?.once('close', resolve);
    });

    // When: until the client is dropped for what waits
    storage.run('handler', () => {
      for (let count = 0; count < 12; count++) {
        isSending = true;
        last?.send('x'.repeat(mebibyte), () => seen.push([storage.getStore(), isSending]));
        isSending = false;
      }
    });

    await isClosed;
    await Bun.sleep(5);

    // Then
    expect(seen).toEqual(Array.from({ length: 12 }, () => ['handler', false]));
    stalled.destroy();
  });

  it('takes the arguments of "ws" for a ping, and calls back', async () => {
    // Given
    await start();

    const client = await open();
    const pinged = Promise.withResolvers<unknown>();
    const { last } = RoomGateway;

    client.socket.addEventListener('ping', ({ data }) => {
      pinged.resolve(String(data));
    });

    // When
    const sent = new Promise((resolve) => {
      last?.ping('p', false, resolve);
    });

    // Then
    expect(await pinged.promise).toBe('p');
    expect(await sent).toBeUndefined();

    client.socket.close();
    await client.closed;
    await Bun.sleep(5);

    const late = new Promise((resolve) => {
      last?.ping(resolve);
    });

    expect(await late).toHaveProperty('name', 'SocketClosedError');
  });

  it.each([999, 1005, 1006, 1015, 2000, 5000, 1000.5])(
    'refuses the close code %d, and stays open',
    async (code) => {
      // Given
      await start();

      const client = await open();

      // Then
      expect(() => RoomGateway.last?.close(code)).toThrow(`the code ${code}`);
      client.send('join', 'x');
      expect(await client.take(1)).toEqual([{ event: 'joined', data: 'x' }]);
    },
  );

  it.each([1000, 1011, 3000, 4999])('closes with the code %d', async (code) => {
    // Given
    await start();

    const client = await open();

    // When
    RoomGateway.last?.close(code, 'why');

    // Then
    expect(await client.closed).toEqual({ code, reason: 'why' });
  });

  it('goes on after a value that JSON has no text for', async () => {
    // Given
    await start();

    const client = await open();
    const found: { [name: string]: string } = {};

    // When
    // @ts-expect-error -- as a missing entry of a Map may bring it
    RoomGateway.last?.send(found['none']);
    RoomGateway.last?.send({ event: 'next', data: 1 });

    // Then
    expect(await client.take(2)).toEqual([expect.anything(), { event: 'next', data: 1 }]);
  });

  it('tells no error for an empty message', async () => {
    // Given
    await start();
    await open();

    const callback = jest.fn();

    // When
    RoomGateway.last?.send('', callback);
    await Bun.sleep(5);

    // Then
    expect(callback.mock.calls).toEqual([[]]);
  });

  it('compresses when asked, and measures what a compressed message unpacks to', async () => {
    // Given
    await start({ perMessageDeflate: true });

    const client = await open();

    // When
    RoomGateway.last?.send('x'.repeat(5000), { compress: true });
    client.send('join', 'room');

    // Then
    expect(client.socket.extensions).toContain('permessage-deflate');
    await client.closedOr(50);
    expect(client.count).toBe(2);
    client.send('join', 'x'.repeat(2 * mebibyte));
    expect((await client.closed).code).toBe(1009);
  });

  it.each([
    ['returns', '{"event":"large"}'],
    ['sends', '{"event":"sent"}'],
  ])('reads no more from a client that does not read what a handler %s', async (_how, text) => {
    // Given
    await start();

    const stalled = await TestingClient.openStalled(sut.port);

    // When
    for (let count = 0; count < 8; count++) stalled.write(TestingClient.frame(text));

    // Then
    await waitUntil(() => RoomGateway.last?.isPaused === true);
    stalled.resume();
    await waitUntil(() => RoomGateway.last?.isPaused === false);
    expect(RoomGateway.last?.readyState).toBe(1);
    stalled.destroy();
  });

  it('hears a client that wants to stop what the application sends', async () => {
    // Given
    await start();

    const slow = await TestingClient.openStalled(sut.port);

    for (let count = 0; count < 6; count++) RoomGateway.last?.send('x'.repeat(mebibyte));

    // When: the first gets no answer
    slow.write(TestingClient.frame('{"event":"tell"}'));
    slow.write(TestingClient.frame('{"event":"wait"}'));

    // Then
    await waitUntil(() => RoomGateway.running === 1);
    expect(RoomGateway.last?.isPaused).toBe(false);
    slow.destroy();
  });

  it('forgets a client that has left while its messages wait', async () => {
    // Given
    await start({ maxConcurrentMessages: 1, idleTimeout: 1000 });

    const leaving = await TestingClient.openStalled(sut.port);

    for (let count = 0; count < 3; count++) leaving.write(TestingClient.frame('{"event":"wait"}'));

    await waitUntil(() => RoomGateway.last?.isPaused === true);
    leaving.destroy();
    await once(leaving, 'close');

    // When: the first may still leave, the second waits
    await new Promise<unknown>((resolve) => {
      RoomGateway.last?.send('a');
      RoomGateway.last?.send('b', resolve);
    });

    // Then
    await waitUntil(() => RoomGateway.left.length > 0);
    expect(RoomGateway.last?.readyState).not.toBe(1);
  }, 20_000);

  it('stops reading while the application asks it to', async () => {
    // Given
    await start();

    const client = await open();

    // When
    RoomGateway.last?.pause();
    client.send('join', 'a');
    await Bun.sleep(20);

    // Then
    expect(client.count).toBe(0);
    RoomGateway.last?.resume();
    expect(await client.take(1)).toHaveLength(1);
  });
});
