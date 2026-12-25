import { connect } from 'node:net';

import type { BeforeApplicationShutdown } from '@nestjs/common';
import { Controller, Get, HttpStatus, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import type { NestBunApplication } from '../src/index.ts';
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

@Controller()
class SlowController implements BeforeApplicationShutdown {
  @Get('slow')
  public async answer(): Promise<string> {
    gates.arrival.resolve();
    await gates.request.promise;

    return 'done';
  }

  @Get('fast')
  public answerAtOnce(): string {
    return 'ok';
  }

  public async beforeApplicationShutdown(): Promise<void> {
    await gates.shutdown.promise;
  }
}

@Module({ controllers: [SlowController] })
class SlowModule {}

describe('A BunAdapter application that closes', () => {
  it.each([
    [true, HttpStatus.SERVICE_UNAVAILABLE, 'Service Unavailable', 'close'],
    [false, HttpStatus.OK, 'ok', null],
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

      gates.request.resolve();

      const early = await running;
      const earlyText = await early.text();

      gates.shutdown.resolve();
      await closed;

      // Then
      expect([late.status, lateText]).toEqual([status, text]);
      expect(late.headers.get('connection')).toBe(connection);
      expect(earlyText).toBe('done');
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
