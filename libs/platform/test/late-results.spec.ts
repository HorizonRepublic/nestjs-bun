import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';

import { Controller, Get, Module, StreamableFile } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { Observable } from 'rxjs';

import { IdleConnections } from '../src/adapters/utils/idle-connections.ts';
import type { BunHttpRequest, BunHttpResponse, NestBunApplication } from '../src/index.ts';
import { BunAdapter } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';
import type { NextFunction } from '../src/types/route.ts';

let released = Promise.withResolvers<string>();

// Nothing but the request holds it
const beQuiet = (): Observable<never> =>
  new Observable(() => () => {
    released.resolve('observable');
  });

const openQuiet = (): ReadableStream => {
  let timer: NodeJS.Timeout;

  return new ReadableStream({
    start: (controller): void => {
      timer = setInterval(() => controller.desiredSize, 5);
    },
    cancel: (): void => {
      clearInterval(timer);
      released.resolve('stream');
    },
  });
};

@Controller()
class QuietController {
  @Get('observable')
  public observe(): Observable<never> {
    return beQuiet();
  }

  @Get('late-observable')
  public async observeLate(): Promise<Observable<never>> {
    await wait(60);

    return beQuiet();
  }

  @Get('stream')
  public stream(): ReadableStream {
    return openQuiet();
  }

  @Get('text')
  public show(): string {
    return 'text';
  }

  @Get('file')
  public send(): StreamableFile {
    return new StreamableFile(Buffer.from('file'));
  }
}

@Module({ controllers: [QuietController] })
class QuietModule {}

describe('What a handler returns when something else has answered', () => {
  const check = Number(Reflect.get(IdleConnections, 'checkMs'));
  const idle = Number(Reflect.get(IdleConnections, 'idleMs'));

  // What an application may keep: one that nothing holds is told of no end
  const held: BunHttpRequest[] = [];
  let app: NestBunApplication;

  afterAll(() => {
    Reflect.set(IdleConnections, 'checkMs', check);
    Reflect.set(IdleConnections, 'idleMs', idle);
  });

  beforeEach(() => {
    Reflect.set(IdleConnections, 'mostHeld', 200);
    Reflect.set(IdleConnections, 'checkMs', 20);
    Reflect.set(IdleConnections, 'idleMs', 100);
    held.length = 0;
    released = Promise.withResolvers<string>();
  });

  afterEach(async () => {
    await app.close();
  });

  const start = async (
    fastRoutes: boolean,
    act: (request: BunHttpRequest, response: BunHttpResponse) => void,
    listens = true,
  ): Promise<string> => {
    app = await NestFactory.create(QuietModule, new BunAdapter({ fastRoutes }), { logger: false });

    app.use((request: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
      act(request, response);
      next();
    });

    if (!listens) {
      await app.init();

      return '';
    }

    await app.listen(0, Loopback.host);

    return app.getUrl();
  };

  it.each([
    ['observable', 'observable', true],
    ['observable', 'observable', false],
    ['late-observable', 'observable', true],
    ['late-observable', 'observable', false],
    ['stream', 'stream', true],
    ['stream', 'stream', false],
  ])('is released: /%s, a quiet %s, with fastRoutes %p', async (path, kind, fastRoutes) => {
    // Given: a time limit of the application
    const origin = await start(fastRoutes, (_request, response) => {
      setTimeout(() => response.status(503).send('too slow'), 20);
    });

    // When
    const sut = await fetch(`${origin}/${path}`);

    // Then
    expect(await sut.text()).toBe('too slow');
    Bun.gc(true);
    expect(await released.promise).toBe(kind);
  });

  it('is released when it comes late and an earlier listener has gone', async () => {
    // Given: as on-finished does for a log of requests
    const origin = await start(true, ({ socket }, response) => {
      const note = jest.fn();

      socket.on('close', note);
      response.on('finish', () => socket.off('close', note));
      response.status(503).send('too slow');
    });

    Reflect.set(IdleConnections, 'idleMs', 10);

    // When
    await fetch(`${origin}/late-observable`);

    // Then
    expect(await released.promise).toBe('observable');
  });

  it.each(['fetch', 'inject'])('is released before the application has closed: %s', async (way) => {
    // Given
    const order: string[] = [];

    const origin = await start(
      true,
      (_request, response) => {
        setTimeout(() => response.status(503).send('too slow'), 20);
      },
      way === 'fetch',
    );

    Reflect.set(IdleConnections, 'idleMs', idle);
    void released.promise.then(() => order.push('released'));

    await (way === 'inject' ? app.inject('/observable') : fetch(`${origin}/observable`));
    await wait(50);

    // When
    await app.close();
    order.push('closed');

    // Then
    expect(order).toEqual(['released', 'closed']);
  });

  it('is released at once when it comes after the application has closed', async () => {
    // Given
    const origin = await start(true, (_request, response) => {
      response.status(503).send('too slow');
    });

    Reflect.set(IdleConnections, 'idleMs', idle);
    await (await fetch(`${origin}/late-observable`)).text();

    // When
    await app.close();

    // Then
    expect(await released.promise).toBe('observable');
  });

  it('shows the signal as aborted when the client had left before the answer', async () => {
    // Given
    const seen = Promise.withResolvers<boolean>();
    const leaving = new AbortController();

    const origin = await start(true, (request, response) => {
      request.webRequest.signal.addEventListener('abort', () => {
        response.status(503).send('too slow');

        setTimeout(() => {
          seen.resolve(request.signal.aborted);
        }, 5);
      });

      leaving.abort();
    });

    // When
    await fetch(`${origin}/observable`, { signal: leaving.signal }).catch(() => undefined);

    // Then
    expect(await seen.promise).toBeTrue();
  });

  it('keeps few requests that nobody uses any more', async () => {
    // Given
    const requests: WeakRef<BunHttpRequest>[] = [];

    const origin = await start(true, (request) => {
      requests.push(new WeakRef(request));
      request.socket.on('close', () => request.url);
    });

    Reflect.set(IdleConnections, 'idleMs', idle);
    Reflect.set(IdleConnections, 'mostHeld', 2);

    // When
    for (let count = 0; count < 20; count++) {
      // oxlint-disable-next-line no-await-in-loop -- one after another, so that few are under way
      await (await fetch(`${origin}/text`)).text();
    }

    await wait(50);
    Bun.gc(true);
    await wait(50);
    Bun.gc(true);

    // Then
    expect(requests.filter((request) => request.deref() !== undefined).length).toBeLessThan(5);
  });

  it('is released, and the application closes, though another listener throws', async () => {
    // Given
    const failures: unknown[] = [];

    const origin = await start(true, ({ socket, path }, response) => {
      if (path === '/observable') setTimeout(() => response.status(503).send('too slow'), 20);
      else {
        socket.on('close', () => {
          throw new RangeError('broken');
        });
      }
    });

    Reflect.set(IdleConnections, 'idleMs', idle);
    await (await fetch(`${origin}/text`)).text();
    await (await fetch(`${origin}/observable`)).text();
    await wait(50);

    // The runner would take the error for its own
    const tick = jest.spyOn(process, 'nextTick').mockImplementation((act: () => void) => {
      queueMicrotask(() => {
        try {
          act();
        } catch (error) {
          failures.push(error);
        }
      });
    });

    // When
    await app.close();

    // Then
    expect(await released.promise).toBe('observable');
    tick.mockRestore();
    expect(failures).toEqual([new RangeError('broken')]);
  });

  it('leaves the signal of an answered request alone', async () => {
    // Given
    const seen = Promise.withResolvers<boolean>();

    const origin = await start(true, (request) => {
      held.push(request);

      request.socket.on('close', () => {
        seen.resolve(request.signal.aborted);
      });
    });

    // When
    await fetch(`${origin}/text`);

    // Then
    expect(await seen.promise).toBeFalse();
  });

  it('leaves the connection of a gateway open, whose client stays after a poll', async () => {
    // Given
    const note = jest.fn();

    const origin = await start(true, (request, response) => {
      const { socket } = request;

      held.push(request);
      response.isForGateway = true;
      socket.on('close', note);
    });

    // When
    await fetch(`${origin}/text`);
    await wait(200);

    // Then
    expect(note).not.toHaveBeenCalled();
  });

  it('gives "close" of the socket some time after the answer, and then shows it as destroyed', async () => {
    // Given
    const seen = Promise.withResolvers<boolean[]>();

    const origin = await start(true, (request, response) => {
      const { socket } = request;
      const states: boolean[] = [];

      held.push(request);

      void once(response, 'close').then(() => states.push(socket.destroyed));

      socket.on('close', () => {
        seen.resolve([...states, socket.destroyed]);
      });
    });

    // When
    await fetch(`${origin}/text`);

    // Then
    expect(await seen.promise).toEqual([false, true]);
  });
});
