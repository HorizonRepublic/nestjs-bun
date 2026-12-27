import {
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Sse,
} from '@nestjs/common';
import type { BeforeApplicationShutdown, MessageEvent } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { finalize, NEVER, of } from 'rxjs';
import type { Observable } from 'rxjs';

import { BunAdapter } from '@nestjs-bun/platform';

import { ExampleProcess } from '../../support/example-process.ts';
import { RunningApp } from '../../support/running-app.ts';
import { RunningExample } from '../../support/running-example.ts';
import { AdoptionsController } from './steady/adoptions.controller.ts';
import { AdoptionsService } from './steady/adoptions.service.ts';
import { AppModule as SteadyModule } from './steady/app.module.ts';

/** The text of a stream, up to a part that has to come. */
const readUntil = async ({ body }: Response, end: string): Promise<string> => {
  const decoder = new TextDecoder();
  let text = '';

  for await (const part of body ?? []) {
    text += decoder.decode(part, { stream: true });

    if (text.includes(end)) break;
  }

  return text;
};

describe('HTTP / Streaming', () => {
  it('sends objects as lines, and a Response as it is', async () => {
    await using app = await RunningExample.start('http/streaming/main.ts');

    const list = await app.fetch('/cats');
    const page = await app.fetch('/cats/page');

    expect(list.headers.get('content-type')).toBe('application/x-ndjson');
    expect(await list.text()).toBe('{"name":"Tom"}\n{"name":"Mia"}\n');
    expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(await page.text()).toBe('<p>Tom sleeps.</p>');
  });

  it('sends an event to who listens', async () => {
    await using app = await RunningExample.start('http/streaming/main.ts');

    const response = await app.fetch('/adoptions/events');

    await app.fetch('/adoptions/Tom', { method: 'POST' });

    expect(await readUntil(response, 'Tom')).toContain(
      'id: 1\ndata: {"name":"Tom"}\n',
    );
    expect(response.headers.get('content-type')).toBe('text/event-stream');
    expect(response.headers.get('x-accel-buffering')).toBe('no');
  });

  it('stops a generator and an event source when the client leaves', async () => {
    const stopped = {
      ticks: Promise.withResolvers<void>(),
      events: Promise.withResolvers<void>(),
    };

    @Controller()
    class TicksController {
      @Get('ticks')
      async *tick() {
        try {
          while (true) {
            yield 'tick ';
            // oxlint-disable-next-line no-await-in-loop -- one tick after the other
            await Bun.sleep(1);
          }
        } finally {
          stopped.ticks.resolve();
        }
      }

      @Sse('events')
      listen(): Observable<MessageEvent> {
        return NEVER.pipe(finalize(stopped.events.resolve));
      }

      @Get('broken')
      async *break() {
        yield 'Tom ';
        await Bun.sleep(1);

        throw new TypeError('of the source');
      }

      @Get('refused')
      async *refuse() {
        if (stopped.ticks !== null) throw new NotFoundException();

        yield 'Tom';
      }

      @Sse('pings')
      ping(): Observable<MessageEvent> {
        return of({ comment: 'ping' });
      }
    }

    @Module({ controllers: [TicksController] })
    class TicksModule {}

    await using app = await RunningApp.start(
      await NestFactory.create(TicksModule, new BunAdapter(), { logger: false }),
    );

    const client = new AbortController();

    await Promise.all(
      ['/ticks', '/events'].map((path) =>
        app.fetch(path, { signal: client.signal }),
      ),
    );

    client.abort();
    await Promise.all([stopped.ticks.promise, stopped.events.promise]);

    expect((await app.fetch('/refused')).status).toBe(404);
    expect(await (await app.fetch('/pings')).text()).toBe('\n: ping\n\n');

    await expect(
      app.fetch('/broken').then((response) => response.text()),
    ).rejects.toThrow('closed unexpectedly');
  });

  it('cuts the work for a client that has disconnected', async () => {
    const isCut = Promise.withResolvers<void>();

    using reports = Bun.serve({
      port: 0,
      fetch: async ({ url, signal }) => {
        if (url.endsWith('2024')) return new Response('2024 ');

        signal.addEventListener('abort', () => {
          isCut.resolve();
        });
        await isCut.promise;

        return new Response('late');
      },
    });

    await using app = await ExampleProcess.start('http/streaming/main.ts', {
      env: { REPORTS_URL: `http://localhost:${reports.port}` },
    });

    const client = new AbortController();
    const response = await app.fetch('/reports', { signal: client.signal });

    expect(await readUntil(response, '2024')).toBe('2024 ');
    client.abort();

    await isCut.promise;
    await app.waitFor(/The client has disconnected/);
  });

  it('ends event streams at once when the application closes', async () => {
    const app = await RunningApp.start(
      await NestFactory.create(
        SteadyModule,
        new BunAdapter({ shutdownTimeout: 60_000 }),
        {
          logger: false,
        },
      ),
    );

    const response = await app.fetch('/adoptions/events');
    const text = response.text();

    await app[Symbol.asyncDispose]();

    expect(await text).toBe('\n');
  });

  it('ends the stream of a client that connects after the signal', async () => {
    @Injectable()
    class SlowHook implements BeforeApplicationShutdown {
      readonly reached = Promise.withResolvers<void>();
      readonly go = Promise.withResolvers<void>();

      async beforeApplicationShutdown() {
        this.reached.resolve();
        await this.go.promise;
      }
    }

    @Module({ imports: [SteadyModule], providers: [SlowHook] })
    class SlowModule {}

    const nest = await NestFactory.create(
      SlowModule,
      new BunAdapter({ shutdownTimeout: 60_000 }),
      { logger: false },
    );
    const app = await RunningApp.start(nest);
    const closed = app[Symbol.asyncDispose]();
    const hook = nest.get(SlowHook);

    await hook.reached.promise;

    const response = await app.fetch('/adoptions/events');

    hook.go.resolve();
    await closed;

    expect(await response.text()).toBe('\n');
  });

  it('sends a comment every 15 seconds', () => {
    jest.useFakeTimers();

    const events: MessageEvent[] = [];
    const service = new AdoptionsService();

    new AdoptionsController(service)
      .listen()
      .subscribe((event) => events.push(event));
    jest.advanceTimersByTime(30_000);
    service.onModuleDestroy();
    jest.useRealTimers();

    expect(events).toEqual([{ comment: 'ping' }, { comment: 'ping' }]);
  });
});
