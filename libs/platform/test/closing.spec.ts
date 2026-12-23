import type { BeforeApplicationShutdown } from '@nestjs/common';
import { Controller, Get, HttpStatus, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import type { NestBunApplication } from '../src/index.ts';
import { BunAdapter } from '../src/index.ts';

interface Gate {
  promise: Promise<void>;
  resolve(): void;
}

const gates: Record<'request' | 'shutdown', Gate> = {
  request: Promise.withResolvers<void>(),
  shutdown: Promise.withResolvers<void>(),
};

@Controller()
class SlowController implements BeforeApplicationShutdown {
  @Get('slow')
  public async answer(): Promise<string> {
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
      gates.request = Promise.withResolvers<void>();
      gates.shutdown = Promise.withResolvers<void>();

      const sut = await NestFactory.create<NestBunApplication>(SlowModule, new BunAdapter(), {
        logger: false,
        return503OnClosing,
      });

      await sut.listen(0, '127.0.0.1');

      const origin = await sut.getUrl();
      const running = fetch(`${origin}/slow`);

      await Bun.sleep(20);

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
