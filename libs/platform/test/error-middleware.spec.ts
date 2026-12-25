import {
  ConflictException,
  Controller,
  Get,
  Module,
  UnauthorizedException,
  UseInterceptors,
} from '@nestjs/common';
import type {
  CallHandler,
  ExecutionContext,
  INestApplication,
  NestInterceptor,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { AbstractHttpAdapter } from '@nestjs/core';
import { NodeAdapter } from '@nestjs/platform-node';

import type { Observable } from 'rxjs';

import { BunAdapter } from '../src/index.ts';
import type { BunHttpRequest, BunHttpResponse, NestBunApplication } from '../src/index.ts';
import { RawHttp } from '../src/testing/raw-http.ts';

type Next = (error?: unknown) => void;

interface HookedAdapter {
  setOnRequestHook?(
    hook: (request: unknown, response: unknown, done: (error?: unknown) => void) => void,
  ): void;
}

type Middleware = (request: BunHttpRequest, response: BunHttpResponse, next: Next) => unknown;

type ErrorMiddleware = (
  error: Error,
  request: BunHttpRequest,
  response: BunHttpResponse,
  next: Next,
) => unknown;

class PassInterceptor implements NestInterceptor {
  public intercept(_context: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle();
  }
}

@Controller()
class CatsController {
  @Get('cats')
  public list(): string {
    return 'cats';
  }

  @Get('cats/first')
  public first(): object {
    return { name: 'Tom' };
  }

  @Get('cats/nothing')
  public doNothing(): void {}

  @Get('cats/intercepted')
  @UseInterceptors(PassInterceptor)
  public intercept(): object {
    return { name: 'Tom' };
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

// As a tool that signs or stores each answer before it leaves
const failFirstAnswer: Middleware = (_request, response, next) => {
  let isFirst = true;

  const failFirst =
    (answer: (body: unknown) => unknown) =>
    async (body: unknown): Promise<unknown> => {
      await Promise.resolve();

      if (!isFirst) return answer(body);

      isFirst = false;

      throw new ConflictException('from the tool');
    };

  Object.assign(response, {
    json: failFirst(response.json.bind(response)),
    send: failFirst((body) => response.end(typeof body === 'string' ? body : JSON.stringify(body))),
  });

  next();
};

const goOn: ErrorMiddleware = (_error, _request, _response, next) => {
  next();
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

  it.each<[string, ErrorMiddleware, string]>([
    ['answers it', answer, '299 from a hook at /cats'],
    ['goes on', goOn, '200 cats'],
  ])('gets an error of a request hook, and %s', async (_what, handler, expected) => {
    // Given
    const adapter: HookedAdapter = Object(app.getHttpAdapter());

    adapter.setOnRequestHook?.((_request, _response, done) => {
      done(new ConflictException('from a hook'));
    });

    await start(handler);

    // Then
    expect(await ask('/cats')).toBe(expected);
  });

  it.each(['/cats/first', '/cats/intercepted', '/cats'])(
    'leaves an answer of %s that fails by the promise of a library to the filters',
    async (path) => {
      // Given
      let isFirst = true;

      const failFirst = (answer: () => unknown): unknown => {
        if (!isFirst) return answer();

        isFirst = false;

        // Not one of JavaScript, as those of Bluebird
        return {
          // oxlint-disable-next-line unicorn/no-thenable -- that is what it is about
          then: (_resolve: unknown, reject: (error: Error) => void): void => {
            setImmediate(reject, new ConflictException('from the library'));
          },
        };
      };

      const wrap: Middleware = (_request, response, next) => {
        const json = response.json.bind(response);
        const send = response.send.bind(response);

        Object.assign(response, {
          json: (body: object) => failFirst(() => json(body)),
          send: (body: string) => failFirst(() => send(body)),
        });

        next();
      };

      await start(wrap);

      // Then
      expect(await ask(path)).toStartWith('409 ');
    },
  );

  it.each(['/cats/first', '/cats/intercepted', '/cats/nothing', '/cats'])(
    'leaves an answer of %s that fails late to the filters',
    async (path) => {
      // Given
      await start(failFirstAnswer);

      // Then
      expect(await ask(path)).toStartWith('409 ');
    },
  );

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
  let app: NestBunApplication;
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

    app = await NestFactory.create<NestBunApplication>(CatsModule, new BunAdapter(), {
      logger: false,
    });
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

  it('runs a route once, whoever fails after it was reached', async () => {
    // Given
    const failures: Middleware[] = [
      (_request, _response, next): never => {
        next();

        throw new ConflictException('thrown');
      },
      async (_request, _response, next): Promise<never> => {
        next();
        await Bun.sleep(1);

        throw new ConflictException('rejected');
      },
      (_request, _response, next): void => {
        next();
        next(new ConflictException('passed'));
      },
      (_request, _response, next): never => {
        next(new ConflictException('first'));

        throw new ConflictException('second');
      },
    ];

    for (const [index, handler] of failures.entries()) app.use(`/${index}`, handler);

    app.use(goOn);

    app.getHttpAdapter().get('/*path', (request: BunHttpRequest, response: BunHttpResponse) => {
      handled.push(request.url);

      setTimeout(() => {
        if (!response.headersSent) response.send('done');
      }, 3);
    });

    await app.listen(0, '127.0.0.1');

    // When
    for (const index of failures.keys()) {
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      await ask(`/${index}`);
    }

    await Bun.sleep(10);

    // Then
    expect(handled).toEqual(['/0', '/1', '/2', '/3']);
  });

  it.each([undefined, null, 0, ''])('does not take a refusal with %p for none', async (reason) => {
    // Given
    app.use('/rejected', () => Promise.reject(reason));

    app.use('/thrown', () => {
      // oxlint-disable-next-line typescript/only-throw-error -- what careless code does
      throw reason;
    });

    app.use((error: unknown, _request: unknown, _response: unknown, next: Next) => {
      next(error);
    });

    app.getHttpAdapter().get('/*path', (_request, response: BunHttpResponse) => {
      response.send('secret');
    });

    await app.listen(0, '127.0.0.1');

    // Then
    expect(await ask('/rejected')).toBe(500);
    expect(await ask('/thrown')).toBe(500);
  });

  it.each(['/raw?#', '/raw#x', '/%zz'])(
    'does not bring on a request for %s, which no guard has seen',
    async (target) => {
      // Given
      app.use((_request: unknown, _response: unknown, next: Next) => {
        next(new UnauthorizedException());
      });

      app.getHttpAdapter().get('/health', failRoute);
      app.use(goOn);

      app.getHttpAdapter().get('/*path', (_request, response: BunHttpResponse) => {
        response.send('secret');
      });

      await app.listen(0, '127.0.0.1');

      // When
      const answer = await RawHttp.send(
        app.getHttpServer().address()?.port ?? 0,
        `GET ${target} HTTP/1.1\r\nHost: localhost`,
      );

      // Then
      expect(answer).toStartWith('HTTP/1.1 400 ');
      expect(answer).not.toContain('secret');
    },
  );

  it('ends a request whose URL was broken on the way, once', async () => {
    // Given
    app.use((request: BunHttpRequest, _response: unknown, next: Next) => {
      handled.push(request.url);
      request.url = decodeURIComponent(request.url);
      next();
    });

    app.use(goOn);
    app.use('/files', failRoute);
    await app.listen(0, '127.0.0.1');

    // Then
    expect(await ask('/%25zz')).toBe(400);
    expect(handled).toEqual(['/%25zz']);
  });

  it('does not let one that waited pass the guard of a later stage', async () => {
    // Given
    const waiting: Next[] = [];

    app.use((_request: unknown, _response: unknown, next: Next) => {
      next();

      throw new ConflictException('audit');
    });

    app.use((_request: unknown, _response: unknown, next: Next) => {
      waiting.push(next);
    });

    app.getHttpAdapter().get('/health', failRoute);
    app.use(goOn);
    app.getHttpAdapter().get('/ready', failRoute);

    app.use((_request: unknown, _response: unknown, next: Next) => {
      for (const goOnEarlier of waiting) goOnEarlier();

      setTimeout(() => {
        next(new UnauthorizedException());
      }, 2);
    });

    app.getHttpAdapter().get('/*path', (_request, response: BunHttpResponse) => {
      response.send('secret');
    });

    await app.listen(0, '127.0.0.1');

    // Then
    expect(await ask('/account')).toBe(401);
  });

  it.each(['/cats#x', '/%zz'])('is not asked about a request sent on to %s', async (url) => {
    // Given
    app.use((request: BunHttpRequest, _response: unknown, next: Next) => {
      request.url = url;
      next();

      throw new ConflictException('late');
    });

    app.use(record);
    await app.listen(0, '127.0.0.1');

    // Then
    expect(await ask('/cats')).toBe(400);
    expect(handled).toEqual([]);
  });

  it.each(['/%zz', '/cats#x', undefined])('is not asked about an error for %p', async (url) => {
    // Given
    app.use((request: { url: string | undefined }, _response: unknown, next: Next) => {
      request.url = url;

      setTimeout(() => {
        next(new ConflictException('refused'));
      }, 1);
    });

    app.use(record);
    app.getHttpAdapter().get('/raw', failRoute);
    app.use(record);
    await app.listen(0, '127.0.0.1');

    // Then
    expect(await ask('/cats')).toBe(409);
    expect(handled).toEqual([]);
  });

  it('does not get a request that Express has made its own', async () => {
    // Given
    app.use((request: object) => {
      Object.setPrototypeOf(request, {});

      return Bun.sleep(1).then(() => {
        throw new ConflictException('from Express');
      });
    });

    app.getHttpAdapter().get('/health', failRoute);
    app.use(record);
    await app.listen(0, '127.0.0.1');

    // Then
    expect(await ask('/cats')).toBe(500);
    expect(handled).toEqual([]);
  });

  it('leaves no way to another route once the filters have the error', async () => {
    // Given
    app.getHttpAdapter().get('/raw', (_request: unknown, _response: unknown, next: unknown) => {
      if (typeof next !== 'function') return;

      next(new ConflictException('refused'));
      next();
    });

    app.getHttpAdapter().get('/raw', () => {
      handled.push('second route');
    });

    await app.listen(0, '127.0.0.1');

    // Then
    expect(await ask('/raw')).toBe(409);
    expect(handled).toEqual([]);
  });

  it('leaves no way to a route that still waits for the body', async () => {
    // Given
    const { promise: isRefused, resolve: refuse } = Promise.withResolvers<void>();

    app.getHttpAdapter().post('/raw', (_request: unknown, _response: unknown, next: unknown) => {
      if (typeof next !== 'function') return;

      next();
      next(new ConflictException('refused'));
      refuse();
    });

    app.useBodyParser('json');

    app.getHttpAdapter().post('/raw', () => {
      handled.push('second route');
    });

    await app.listen(0, '127.0.0.1');

    const body = new ReadableStream({
      start: async (controller): Promise<void> => {
        controller.enqueue('{"a":');
        await isRefused;
        await Bun.sleep(5);
        controller.enqueue('1}');
        controller.close();
      },
    });

    // When
    const { status } = await fetch(`${await app.getUrl()}/raw`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    });

    await Bun.sleep(10);

    // Then
    expect(status).toBe(409);
    expect(handled).toEqual([]);
  });

  it('gets the errors of the body, with what the http-errors package gives them', async () => {
    // Given
    app.useBodyParser('json');

    app.use(
      (error: { status?: number }, _request: unknown, response: BunHttpResponse, _next: Next) =>
        response.status(error.status ?? 500).send('bad'),
    );

    await app.listen(0, '127.0.0.1');

    // When
    const response = await fetch(await app.getUrl(), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{',
    });

    // Then
    expect(`${response.status} ${await response.text()}`).toBe('400 bad');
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

describe('A body that BunAdapter refuses', () => {
  it.each([
    ['by its length', { 'content-type': 'application/json' }, `{"a":"${'x'.repeat(2e5)}"}`],
    ['by its encoding', { 'content-type': 'application/json', 'content-encoding': 'x' }, '{}'],
    ['once it is read', { 'content-type': 'application/json' }, '{'],
  ])('reaches error middleware behind the routes %s', async (_how, headers, body) => {
    // Given
    const app = await NestFactory.create(CatsModule, new BunAdapter(), { logger: false });

    await app.init();
    app.use(answer);
    await app.listen(0, '127.0.0.1');

    // When
    const sut = await fetch(`${await app.getUrl()}/cats`, { method: 'POST', headers, body });

    // Then
    expect(sut.status).toBe(299);
    await sut.text();
    await app.close();
  });
});
