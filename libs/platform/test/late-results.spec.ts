import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';

import { Controller, Get, Module, StreamableFile } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { Observable } from 'rxjs';

import { ClientConnection } from '../src/adapters/client-connection.ts';
import type { BunHttpRequest, BunHttpResponse, NestBunApplication } from '../src/index.ts';
import { BunAdapter } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';
import type { NextFunction } from '../src/types/route.ts';

let released = Promise.withResolvers<string>();

const beQuiet = (): Observable<never> =>
  new Observable(() => () => {
    released.resolve('observable');
  });

const openQuiet = (): ReadableStream =>
  new ReadableStream({
    cancel: (): void => {
      released.resolve('stream');
    },
  });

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
  const idle = Number(Reflect.get(ClientConnection, 'idleMs'));
  let app: NestBunApplication;

  beforeAll(() => {
    Reflect.set(ClientConnection, 'idleMs', 100);
  });

  afterAll(() => {
    Reflect.set(ClientConnection, 'idleMs', idle);
  });

  beforeEach(() => {
    released = Promise.withResolvers<string>();
  });

  afterEach(async () => {
    await app.close();
  });

  const start = async (
    fastRoutes: boolean,
    act: (request: BunHttpRequest, response: BunHttpResponse) => void,
  ): Promise<string> => {
    app = await NestFactory.create(QuietModule, new BunAdapter({ fastRoutes }), { logger: false });

    app.use((request: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
      act(request, response);
      next();
    });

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

    Reflect.set(ClientConnection, 'idleMs', 10);

    // When
    await fetch(`${origin}/late-observable`);

    // Then
    expect(await released.promise).toBe('observable');
    Reflect.set(ClientConnection, 'idleMs', 100);
  });

  it('leaves the signal of an answered request alone', async () => {
    // Given
    const seen = Promise.withResolvers<boolean>();

    const origin = await start(true, (request) => {
      request.socket.on('close', () => {
        seen.resolve(request.signal.aborted);
      });
    });

    // When
    await fetch(`${origin}/text`);

    // Then
    expect(await seen.promise).toBeFalse();
  });

  it('gives "close" of the socket some time after the answer, and then shows it as destroyed', async () => {
    // Given
    const seen = Promise.withResolvers<boolean[]>();

    const origin = await start(true, ({ socket }, response) => {
      const states: boolean[] = [];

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
