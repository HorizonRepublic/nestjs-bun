import { AsyncLocalStorage } from 'node:async_hooks';
import { once } from 'node:events';
import { createReadStream } from 'node:fs';
import { connect } from 'node:net';
import type { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import type { BeforeApplicationShutdown } from '@nestjs/common';
import { Controller, Get, HttpStatus, Module, StreamableFile } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import type { BunHttpRequest, BunHttpResponse, NestBunApplication } from '../src/index.ts';
import { BunAdapter } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';

interface Gate {
  promise: Promise<void>;
  resolve(): void;
}

const gates: Record<'arrival' | 'request' | 'shutdown', Gate> = {
  arrival: Promise.withResolvers<void>(),
  request: Promise.withResolvers<void>(),
  shutdown: Promise.withResolvers<void>(),
};

const largeFile = join(tmpdir(), `closing-${process.pid}.bin`);
const largeSize = 2 ** 20;
const partSize = 10_000;
const partCount = 300;
const clientCount = 3;
let arrivals = 0;
const streamSize = partCount * partSize;

// Its size, as a slow client gets it
const readSlowly = async (client: Socket, pauseMs = 5): Promise<number> => {
  let size = 0;

  client.on('data', (part: Buffer) => {
    size += part.length;
    client.pause();
    setTimeout(() => client.resume(), pauseMs);
  });

  client.resume();
  await once(client, 'close').catch(() => undefined);

  return size;
};

@Controller()
class SlowController implements BeforeApplicationShutdown {
  @Get('slow')
  public async answer(): Promise<string> {
    gates.arrival.resolve();
    await gates.request.promise;

    return 'done';
  }

  @Get('stream')
  public async sendStream(): Promise<StreamableFile> {
    if (++arrivals === clientCount) gates.arrival.resolve();

    await gates.request.promise;

    const parts = Array.from({ length: partCount }, () => new Uint8Array(partSize));

    return new StreamableFile(Readable.from(parts, { objectMode: false }));
  }

  @Get('fast')
  public answerAtOnce(): string {
    return 'ok';
  }

  @Get('file')
  public sendFile(): StreamableFile {
    return new StreamableFile(createReadStream(largeFile));
  }

  public async beforeApplicationShutdown(): Promise<void> {
    await gates.shutdown.promise;
  }
}

@Module({ controllers: [SlowController] })
class SlowModule {}

describe('A BunAdapter application that closes', () => {
  it.each<[string, (response: BunHttpResponse) => void, string]>([
    ['whole', (response): void => void response.send('ok'), 'close'],
    ['whole and large', (response): void => void response.send('x'.repeat(200_000)), 'close'],
    ['without a body', (response): void => void response.status(204).end(), 'close'],
    [
      'in parts',
      (response): void => {
        response.write('o');
        response.end('k');
      },
      'close',
    ],
    [
      'with a header of its own',
      (response): void => void response.setHeader('Connection', 'keep-alive').end('ok'),
      'keep-alive',
    ],
  ])('ends a connection with the next answer: one sent %s', async (_how, answer, expected) => {
    // Given
    gates.shutdown = Promise.withResolvers<void>();

    const sut = await NestFactory.create<NestBunApplication>(SlowModule, new BunAdapter(), {
      logger: false,
    });

    sut.use((_request: BunHttpRequest, response: BunHttpResponse) => {
      answer(response);
    });

    await sut.listen(0, Loopback.host);

    const client = connect(Loopback.readPort(sut.getHttpServer()), Loopback.host);

    const ask = async (): Promise<string> => {
      client.write('GET / HTTP/1.1\r\nHost: h.test\r\n\r\n');

      const [part] = await once(client, 'data');

      return /^connection: (.*)\r$/im.exec(String(part))?.[1] ?? 'none';
    };

    // When
    const before = await ask();

    await Bun.sleep(20);
    client.read();

    const closed = sut.close();
    const after = await ask();

    // Then: while the hook still waits
    if (expected === 'close') await once(client.resume(), 'close');

    expect([before, after]).toEqual([expected === 'close' ? 'none' : expected, expected]);

    client.destroy();
    gates.shutdown.resolve();
    await closed;
  });

  it('answers a client that reads only once it has sent a refused body', async () => {
    // Given
    gates.shutdown = Promise.withResolvers<void>();

    const sut = await NestFactory.create<NestBunApplication>(SlowModule, new BunAdapter(), {
      logger: false,
    });

    await sut.listen(0, Loopback.host);

    const client = connect(Loopback.readPort(sut.getHttpServer()), Loopback.host).pause();
    const size = 3e7;
    const closed = sut.close();

    // When
    client.write(
      `POST /fast HTTP/1.1\r\nHost: h.test\r\nContent-Type: application/json\r\nContent-Length: ${size}\r\n\r\n`,
    );

    await new Promise((resolve) => {
      client.write(Buffer.alloc(size, 'x'), resolve);
    });

    const [answer] = await once(client.resume(), 'data');

    // Then
    expect(String(answer)).toStartWith('HTTP/1.1 413');

    client.destroy();
    gates.shutdown.resolve();
    await closed;
  });

  it.each([
    [true, HttpStatus.SERVICE_UNAVAILABLE, 'Service Unavailable', 'close'],
    [false, HttpStatus.OK, 'ok', 'close'],
  ])(
    'with return503OnClosing: %p answers new requests with %i, and still those that run',
    async (return503OnClosing, status, text, connection) => {
      // Given
      gates.arrival = Promise.withResolvers<void>();
      gates.request = Promise.withResolvers<void>();
      gates.shutdown = Promise.withResolvers<void>();

      const sut = await NestFactory.create<NestBunApplication>(SlowModule, new BunAdapter(), {
        logger: false,
        return503OnClosing,
      });

      await sut.listen(0, '127.0.0.1');

      const origin = await sut.getUrl();
      const running = fetch(`${origin}/slow`);

      await gates.arrival.promise;

      // When
      const closed = sut.close();

      await Bun.sleep(20);

      const late = await fetch(`${origin}/fast`);
      const lateText = await late.text();
      const injected = await sut.inject('/fast');

      gates.request.resolve();

      const early = await running;
      const earlyText = await early.text();

      gates.shutdown.resolve();
      await closed;

      // Then
      expect([late.status, lateText]).toEqual([status, text]);
      expect([injected.statusCode, injected.body]).toEqual([status, text]);
      expect(late.headers.get('connection')).toBe(connection);
      expect(earlyText).toBe('done');
    },
  );

  // Several times, as the end of the file gets into the buffers of the system now and then
  it.each([1, 2, 3, 4, 5, 6])('sends a file to its end to a slow client, %d', async () => {
    // Given
    gates.shutdown = Promise.withResolvers<void>();
    gates.shutdown.resolve();
    await Bun.write(largeFile, new Uint8Array(largeSize));

    const sut = await NestFactory.create<NestBunApplication>(SlowModule, new BunAdapter(), {
      logger: false,
    });

    await sut.listen(0, Loopback.host);

    const port = Loopback.readPort(sut.getHttpServer());

    // Nothing is read yet, so the end of the file has to wait
    const client = connect(port, Loopback.host).pause();

    client.write('GET /file HTTP/1.1\r\nHost: x\r\n\r\n');
    await Bun.sleep(100);

    // When
    const closed = sut.close();

    await Bun.sleep(100);

    const size = await readSlowly(client);

    await closed;
    await Bun.file(largeFile).delete();

    // Then
    expect(size).toBeGreaterThan(largeSize);
  });

  // Many times, as the end of an answer is late now and then, and only for its last client
  it.each(Array.from({ length: 12 }, (_, round) => round))(
    'sends answers in parts to their end to slow clients, %d',
    async () => {
      gates.shutdown.resolve();

      // Given
      arrivals = 0;
      gates.arrival = Promise.withResolvers<void>();
      gates.request = Promise.withResolvers<void>();

      const sut = await NestFactory.create<NestBunApplication>(SlowModule, new BunAdapter(), {
        logger: false,
      });

      await sut.listen(0, Loopback.host);

      const port = Loopback.readPort(sut.getHttpServer());

      const clients = Array.from({ length: clientCount }, () => {
        const client = connect(port, Loopback.host);

        client.write('GET /stream HTTP/1.1\r\nHost: x\r\n\r\n');

        return readSlowly(client, 10);
      });

      await gates.arrival.promise;

      // When
      const closed = sut.close();

      await Bun.sleep(5);
      gates.request.resolve();
      await closed;

      // Then
      const sizes = await Promise.all(clients);

      expect(sizes.filter((size) => size <= streamSize)).toEqual([]);
    },
  );

  it('answers 503 to a request that waited for the connection of a running one', async () => {
    // Given
    gates.arrival = Promise.withResolvers<void>();
    gates.request = Promise.withResolvers<void>();

    const sut = await NestFactory.create<NestBunApplication>(SlowModule, new BunAdapter(), {
      logger: false,
      return503OnClosing: true,
    });

    await sut.listen(0, Loopback.host);

    const client = connect(Loopback.readPort(sut.getHttpServer()), Loopback.host);
    const ended = Promise.withResolvers<void>();
    let text = '';

    client.setEncoding('utf8').once('close', ended.resolve);

    client.on('data', (part: string) => {
      // The next request goes out with the answer, as from a pool of one connection
      if (text === '') client.write('GET /fast HTTP/1.1\r\nHost: x\r\n\r\n');

      text += part;
    });

    gates.shutdown = Promise.withResolvers<void>();
    gates.shutdown.resolve();
    client.write('GET /slow HTTP/1.1\r\nHost: x\r\n\r\n');
    await gates.arrival.promise;

    // When
    const closed = sut.close();

    await Bun.sleep(20);
    gates.request.resolve();
    await Promise.all([closed, ended.promise]);

    // Then
    expect(text.match(/HTTP\/1.1 \d+/g)).toEqual(['HTTP/1.1 200', 'HTTP/1.1 503']);
  });

  it('tells the requests it cuts in the context of listen(), not of who closes it', async () => {
    // Given
    const context = new AsyncLocalStorage<string>();
    const arrival = Promise.withResolvers<void>();
    const stores: Record<string, unknown> = {};

    const sut = await NestFactory.create<NestBunApplication>(
      SlowModule,
      new BunAdapter({ shutdownTimeout: 0 }),
      { logger: false },
    );

    sut.use('/hangs', (request: BunHttpRequest, response: BunHttpResponse) => {
      stores['handler'] = context.getStore();
      request.on('close', () => (stores['request'] = context.getStore()));
      response.on('close', () => (stores['response'] = context.getStore()));
      request.socket.on('close', () => (stores['socket'] = context.getStore()));
      arrival.resolve();
    });

    gates.shutdown = Promise.withResolvers<void>();
    gates.shutdown.resolve();
    await context.run('the start', () => sut.listen(0, Loopback.host));

    const client = connect(Loopback.readPort(sut.getHttpServer()), Loopback.host);

    client.on('error', () => undefined).write('GET /hangs HTTP/1.1\r\nHost: x\r\n\r\n');
    await arrival.promise;

    // Or it would be cut before its handler has returned
    await Bun.sleep(5);

    // When
    await context.run('an admin', () => sut.close());

    // Then
    expect(stores).toStrictEqual({
      handler: 'the start',
      request: 'the start',
      response: 'the start',
      socket: 'the start',
    });
  });

  it.each([
    ['cuts them', false],
    ['is not done and one is destroyed', true],
  ])(
    'keeps the context of its first requests when it listens again and %s',
    async (_what, isDestroyed) => {
      // Given
      const context = new AsyncLocalStorage<string>();
      const arrival = Promise.withResolvers<BunHttpResponse>();
      const left = Promise.withResolvers<unknown>();

      const sut = await NestFactory.create<NestBunApplication>(
        SlowModule,
        new BunAdapter({ shutdownTimeout: 100 }),
        { logger: false },
      );

      sut.use('/hangs', (_request: BunHttpRequest, response: BunHttpResponse) => {
        response.on('close', () => {
          left.resolve(context.getStore());
        });

        arrival.resolve(response);
      });

      await context.run('the first', () => sut.listen(0, Loopback.host));

      const server = sut.getHttpServer();
      const client = connect(Loopback.readPort(server), Loopback.host);

      client.on('error', () => undefined).write('GET /hangs HTTP/1.1\r\nHost: x\r\n\r\n');

      const response = await arrival.promise;

      await Bun.sleep(5);

      // When
      server.close();
      context.run('the second', () => server.listen(0, Loopback.host));
      if (isDestroyed) response.destroy();

      // Then
      expect(await left.promise).toBe('the first');
      gates.shutdown = Promise.withResolvers<void>();
      gates.shutdown.resolve();
      await sut.close();
    },
  );

  it('closes before it listened', async () => {
    // Given
    gates.shutdown = Promise.withResolvers<void>();
    gates.shutdown.resolve();

    const sut = await NestFactory.create<NestBunApplication>(SlowModule, new BunAdapter(), {
      logger: false,
      return503OnClosing: true,
    });

    await sut.init();

    // When / Then
    await expect(sut.close()).resolves.toBeUndefined();
  });
});
