import { Controller, Get, Module } from '@nestjs/common';
import type { OnApplicationShutdown, OnModuleDestroy } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

import { ExampleProcess } from '../../support/example-process.ts';
import { RunningApp } from '../../support/running-app.ts';
import { EventsController } from './events.controller.ts';

@Module({ controllers: [EventsController] })
class EventsModule {}

const shortWaits = new URL('../../support/short-waits.ts', import.meta.url)
  .pathname;

const start = async (file: string): Promise<ExampleProcess> =>
  ExampleProcess.start(`production/graceful-shutdown/${file}`, {
    preload: [shortWaits],
  });

describe('Production / Graceful shutdown', () => {
  it('answers what runs, then closes the database and ends with 0', async () => {
    await using app = await start('main.ts');

    const nap = app.fetch('/cats/Tom/nap');

    await app.waitFor(/falls asleep/);

    const code = await app.stop();
    const steps = [
      'Received termination signal SIGTERM',
      'Awaiting 5000ms before shutdown',
      'Timeout reached, shutting down now',
      'Tom wakes up',
      'Database closed',
    ].map((step) => app.output.indexOf(step));

    expect(await (await nap).json()).toEqual({ cat: 'Tom' });
    expect(steps).not.toContain(-1);
    expect(steps).toEqual(steps.toSorted((a, b) => a - b));
    expect(code).toBe(0);
  });

  it('runs onModuleDestroy() before the last answer, onApplicationShutdown() after it', async () => {
    const isAsked = Promise.withResolvers<void>();
    const goOn = Promise.withResolvers<void>();
    const steps: string[] = [];

    @Controller()
    class SlowController implements OnModuleDestroy, OnApplicationShutdown {
      @Get()
      async answer() {
        isAsked.resolve();
        await goOn.promise;
        steps.push('answer');

        return 'Tom';
      }

      onModuleDestroy() {
        steps.push('onModuleDestroy');
        setTimeout(goOn.resolve, 50);
      }

      onApplicationShutdown() {
        steps.push('onApplicationShutdown');
      }
    }

    @Module({ controllers: [SlowController] })
    class SlowModule {}

    const app = await NestFactory.create(SlowModule, new BunAdapter(), {
      logger: false,
    });

    await using running = await RunningApp.start(app);
    const response = running.fetch('/');

    await isAsked.promise;
    await app.close();

    expect((await response).status).toBe(200);
    expect(steps).toEqual(['onModuleDestroy', 'answer', 'onApplicationShutdown']);
  });

  it('still answers after the signal, but for the health check', async () => {
    await using app = await ExampleProcess.start(
      'production/graceful-shutdown/main.ts',
    );

    expect((await app.fetch('/health')).status).toBe(200);

    const stopped = app.stop();

    await app.waitFor(/Awaiting/);

    const health = await app.fetch('/health');
    const other = await app.fetch('/unknown');

    expect([health.status, health.headers.get('connection')]).toEqual([
      503,
      'close',
    ]);
    expect(await health.json()).toMatchObject({ status: 'shutting_down' });
    expect([other.status, other.headers.get('connection')]).toEqual([
      404,
      'close',
    ]);

    void app.stop('SIGKILL');
    await stopped;
  });

  it('waits longer when told so', async () => {
    await using app = await start('long-requests.ts');

    const nap = app.fetch('/cats/Tom/nap');

    await app.waitFor(/falls asleep/);

    expect(await app.stop()).toBe(0);
    expect((await nap).status).toBe(200);
  });

  it('ends a stream of events that would hold it', async () => {
    const app = await NestFactory.create(
      EventsModule,
      new BunAdapter({ shutdownTimeout: Infinity }),
      { logger: false },
    );

    await using running = await RunningApp.start(app);
    const stream = await running.fetch('/cats/events');

    await app.close();

    expect(await stream.text()).not.toContain('error');
  });

  it('lets a handler of a gateway finish', async () => {
    await using app = await ExampleProcess.start(
      'production/graceful-shutdown/gateway-main.ts',
    );

    const client = new WebSocket(app.url.replace('http', 'ws'));
    const answer = Promise.withResolvers<string>();
    const closed = Promise.withResolvers<number>();

    client.addEventListener('open', () => {
      client.send('{"event":"nap"}');
    });

    client.addEventListener('message', ({ data }) => {
      answer.resolve(String(data));
    });

    client.addEventListener('close', ({ code }) => {
      closed.resolve(code);
      answer.reject(new TypeError('Closed before the answer'));
    });

    await app.waitFor(/falls asleep/);

    expect(await app.stop()).toBe(0);
    expect(await answer.promise).toBe('{"event":"awake","data":"Tom"}');
    expect(await closed.promise).toBe(1001);
  });
});
