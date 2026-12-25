import { ConflictException, Controller, Get, Module } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { AbstractHttpAdapter } from '@nestjs/core';
import { NodeAdapter } from '@nestjs/platform-node';

import { BunAdapter } from '../src/index.ts';
import type { BunHttpRequest, BunHttpResponse } from '../src/index.ts';

type Next = (error?: unknown) => void;

type Middleware = (request: BunHttpRequest, response: BunHttpResponse, next: Next) => unknown;

type ErrorMiddleware = (
  error: Error,
  request: BunHttpRequest,
  response: BunHttpResponse,
  next: Next,
) => unknown;

@Controller()
class CatsController {
  @Get('cats')
  public list(): string {
    return 'cats';
  }

  @Get('cats/broken')
  public fail(): never {
    throw new ConflictException('from the route');
  }
}

@Module({ controllers: [CatsController] })
class CatsModule {}

const fail: Middleware = (_request, _response, next) => {
  next(new ConflictException('from middleware'));
};

// A route that Nest knows nothing of
const failRoute = (_request: unknown, _response: unknown, next: unknown): void => {
  if (typeof next === 'function') next(new ConflictException('from middleware'));
};

const failTwice = (_request: unknown, _response: unknown, next: unknown): Promise<never> => {
  if (typeof next === 'function') next(new ConflictException('first'));

  return Promise.reject(new ConflictException('second'));
};

const answer: ErrorMiddleware = ({ message }, { url, baseUrl }, response, _next) => {
  response.status(299).send(`${message} at ${baseUrl}${url}`);
};

const adapters: readonly [string, () => AbstractHttpAdapter][] = [
  ['BunAdapter', (): AbstractHttpAdapter => new BunAdapter()],
  ['NodeAdapter', (): AbstractHttpAdapter => new NodeAdapter()],
];

describe.each(adapters)('Error middleware on %s', (_name, createAdapter) => {
  let app: INestApplication;

  const start = async (...handlers: (Middleware | ErrorMiddleware)[]): Promise<void> => {
    for (const handler of handlers) app.use(handler);

    await app.listen(0, '127.0.0.1');
  };

  const ask = async (path: string): Promise<string> => {
    const response = await fetch((await app.getUrl()) + path);

    return `${response.status} ${await response.text()}`;
  };

  beforeEach(async () => {
    app = await NestFactory.create(CatsModule, createAdapter(), { logger: false });
  });

  afterEach(async () => {
    await app.close();
  });

  it.each<[string, Middleware]>([
    ['next()', fail],
    [
      'throw',
      (): never => {
        throw new ConflictException('from middleware');
      },
    ],
    ['a rejection', (): Promise<never> => Promise.reject(new ConflictException('from middleware'))],
  ])('gets an error of middleware from %s', async (_way, handler) => {
    // Given
    await start(handler, answer);

    // Then
    expect(await ask('/cats?a=1')).toBe('299 from middleware at /cats?a=1');
  });

  it('does not run without an error, nor for one of a route of Nest', async () => {
    // Given
    await start(answer);

    // Then
    expect(await ask('/cats')).toBe('200 cats');
    expect(await ask('/cats/broken')).toStartWith('409 ');
  });

  it('only gets errors of what was added before it', async () => {
    // Given
    await start(answer, fail);

    // Then
    expect(await ask('/cats')).toStartWith('409 ');
  });

  it('runs for its path alone, which it does not see in the URL', async () => {
    // Given
    app.use(fail);
    app.use('/dogs', answer);

    app.use('/cats', (_e: Error, { url }: BunHttpRequest, response: BunHttpResponse, _next: Next) =>
      response.send(`cats ${url}`),
    );

    await start();

    // Then
    expect(await ask('/cats/7')).toBe('200 cats /7');
    expect(await ask('/dogs')).toBe('299 from middleware at /dogs/');
    expect(await ask('/birds')).toStartWith('409 ');
  });

  it('may pass an error on, also another one', async () => {
    // Given
    const seen: string[] = [];

    await start(
      fail,
      (error: Error, _request: unknown, _response: unknown, next: Next) => {
        seen.push(error.message);
        next(new ConflictException('changed'));
      },
      (error: Error, _request: unknown, _response: unknown, _next: Next) => {
        seen.push(error.message);

        throw error;
      },
    );

    // Then
    expect(await ask('/cats')).toContain('changed');
    expect(seen).toEqual(['from middleware', 'changed']);
  });

  it('may deal with an error, and the request goes on after it', async () => {
    // Given
    const seen: string[] = [];

    await start(
      fail,
      (_request: unknown, _response: unknown, next: Next) => {
        seen.push('skipped');
        next();
      },
      (_error: Error, _request: unknown, _response: unknown, next: Next) => {
        next();
      },
      (_request: unknown, _response: unknown, next: Next) => {
        seen.push('after it');
        next();
      },
    );

    // Then
    expect(await ask('/cats')).toBe('200 cats');
    expect(seen).toEqual(['after it']);
  });

  it('does not run the route twice when the one that failed calls next() later', async () => {
    // Given
    let handled = 0;
    const late: Next[] = [];

    await start(
      (_request: unknown, _response: unknown, next: Next) => {
        next(new ConflictException('first'));

        late.push(next);
      },
      (_error: Error, _request: unknown, _response: unknown, next: Next) => {
        next();
      },
      (_request: unknown, _response: unknown, next: Next) => {
        handled++;
        next();
      },
    );

    // When
    const first = await ask('/cats');

    for (const next of late) {
      next();
      next(new ConflictException('late'));
    }

    await Bun.sleep(5);

    // Then
    expect(first).toBe('200 cats');
    expect(handled).toBe(1);
  });

  it('gets errors of routes and middleware before it, when it was added after them', async () => {
    // Given
    app.getHttpAdapter().get('/raw', failRoute);
    app.use('/early', fail);
    app.getHttpAdapter().get('/other', failRoute);
    await start(answer);

    // Then
    expect(await ask('/raw')).toBe('299 from middleware at /raw');
    expect(await ask('/early')).toBe('299 from middleware at /early');
    expect(await ask('/other')).toBe('299 from middleware at /other');
  });

  it('hands an error from one to the next, whatever was added between them', async () => {
    // Given
    const seen: string[] = [];

    const passOn =
      (name: string): ErrorMiddleware =>
      (error, _request, _response, next) => {
        seen.push(name);
        next(error);
      };

    app.getHttpAdapter().get('/raw', failRoute);
    app.use(passOn('first'));
    app.getHttpAdapter().get('/other', failRoute);
    app.use(passOn('second'));
    app.getHttpAdapter().get('/last', failRoute);
    await start(answer);

    // Then
    expect(await ask('/raw')).toBe('299 from middleware at /raw');
    expect(seen).toEqual(['first', 'second']);
  });
});

describe('Error middleware on BunAdapter', () => {
  let app: INestApplication;
  let handled: string[];

  const ask = async (path: string): Promise<number> =>
    (await fetch((await app.getUrl()) + path)).status;

  const record: ErrorMiddleware = ({ message }, _request, response, _next) => {
    handled.push(message);

    setTimeout(() => {
      response.status(299).send('done');
    }, 2);
  };

  beforeEach(async () => {
    handled = [];
    app = await NestFactory.create(CatsModule, new BunAdapter(), { logger: false });
  });

  afterEach(async () => {
    await app.close();
  });

  it('goes on once, however often it calls next()', async () => {
    // Given
    app.use(fail);

    app.use((_error: Error, _request: unknown, _response: unknown, next: Next) => {
      next();
      next();
    });

    app.use((_request: unknown, _response: unknown, next: Next) => {
      handled.push('after');
      next();
    });

    await app.listen(0, '127.0.0.1');

    // Then
    expect(await ask('/cats')).toBe(200);
    expect(handled).toEqual(['after']);
  });

  it('gets the first error only of middleware or a route that fails twice', async () => {
    // Given
    app.use('/early', failTwice);
    app.getHttpAdapter().get('/raw', failTwice);
    app.use(record);
    app.getHttpAdapter().get('/other', failTwice);
    app.use('/same', failTwice);
    app.use(record);
    await app.listen(0, '127.0.0.1');

    // Then
    expect(await ask('/early')).toBe(299);
    expect(await ask('/raw')).toBe(299);
    expect(await ask('/same')).toBe(299);
    expect(handled).toEqual(['first', 'first', 'first']);
  });

  it('leaves an error to the filters when nobody can read the URL any more', async () => {
    // Given
    app.getHttpAdapter().get('/raw', (request: { url: string }, response, next) => {
      request.url = '/%zz';
      failRoute(request, response, next);
    });

    app.use(record);
    await app.listen(0, '127.0.0.1');

    // Then
    expect(await ask('/raw')).toBe(409);
    expect(handled).toEqual([]);
  });
});
