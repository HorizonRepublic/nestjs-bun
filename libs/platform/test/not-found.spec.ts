import { once } from 'node:events';
import { connect } from 'node:net';

import type { INestApplication } from '@nestjs/common';
import { Controller, Get, Logger, Module, RequestMethod } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NodeAdapter } from '@nestjs/platform-node';

import { ResponseStream } from '../src/adapters/response-stream.ts';
import { TimeLimits } from '../src/adapters/utils/time-limits.ts';
import type { BunHttpRequest, BunHttpResponse } from '../src/index.ts';
import { BunAdapter } from '../src/index.ts';
import type { NextFunction } from '../src/types/route.ts';

@Controller()
class PagesController {
  @Get('page')
  public show(): string {
    return 'page';
  }

  @Get('health')
  public check(): string {
    return 'healthy';
  }
}

@Controller()
class FilesController {
  @Get('files/*path/meta')
  public describe(): string {
    return 'meta';
  }

  @Get('cats/:id')
  public find(): string {
    return 'cat';
  }
}

@Module({ controllers: [FilesController] })
class FilesModule {}

@Module({ controllers: [PagesController] })
class PagesModule {}

type Setup = (app: INestApplication) => void;

const shownHeaders = ['content-type', 'content-security-policy', 'x-content-type-options'];

const ask = async (
  adapter: BunAdapter | NodeAdapter,
  setup: Setup,
  path: string,
  method = 'GET',
): Promise<object> => {
  const app = await NestFactory.create(PagesModule, adapter, { logger: false });

  setup(app);
  await app.listen(0, '127.0.0.1');

  const response = await fetch(`${await app.getUrl()}${path}`, { method });

  const answer = {
    status: response.status,
    text: await response.text(),
    headers: shownHeaders.map((name) => response.headers.get(name)),
  };

  await app.close();

  return answer;
};

const leaveRouter = (_request: unknown, _response: unknown, next: NextFunction): void => {
  next('router');
};

const show = (_request: BunHttpRequest, response: BunHttpResponse): void => {
  response.json(response.req.params);
};

const prefixed: Setup = (app) => {
  app.setGlobalPrefix('api', {
    exclude: [
      { path: 'health', method: RequestMethod.GET },
      { path: 'files/*path/meta', method: RequestMethod.GET },
      { path: '{/:lang}/about', method: RequestMethod.GET },
    ],
  });
};

const tenanted: Setup = (app) => {
  app.setGlobalPrefix('v/:tenant');
};

const answering: Setup = (app) => {
  app.setGlobalPrefix('api');

  app.use((_request: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
    response.end('done');
    next();
  });
};

const rewriting: Setup = (app) => {
  app.setGlobalPrefix('api');

  app.use((request: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
    request.url = '/other';
    response.setHeader('Content-Type', 'text/html');
    next();
  });
};

describe('A path without a route, as on NodeAdapter', () => {
  it.each([
    ['/api/page', 'GET'],
    ['/api/none', 'GET'],
    ['/api', 'GET'],
    ['/apix', 'GET'],
    ['/API/page', 'GET'],
    ['/elsewhere?a=1', 'GET'],
    ['/elsewhere', 'HEAD'],
    ['/%3Cscript%3E', 'GET'],
    ['/', 'POST'],
    ['/health', 'GET'],
    ['/health', 'POST'],
    ['/health/x', 'GET'],
    ['/files/a/b/meta', 'POST'],
    ['/en/about', 'POST'],
    ['/about', 'POST'],
  ])('answers %s to %s with a global prefix', async (path, method) => {
    // When
    const actual = await ask(new BunAdapter(), prefixed, path, method);

    // Then
    expect(actual).toEqual(await ask(new NodeAdapter(), prefixed, path, method));
  });

  it.each(['/v/1/none', '/v', '/w/1'])(
    'answers %s with a parameter in the prefix',
    async (path) => {
      // When
      const actual = await ask(new BunAdapter(), tenanted, path);

      // Then
      expect(actual).toEqual(await ask(new NodeAdapter(), tenanted, path));
    },
  );

  it.each(['', '/'])('leaves every path to the filters with the prefix %j', async (prefix) => {
    // Given
    const setup: Setup = (app) => {
      app.setGlobalPrefix(prefix);
    };

    // When
    const answer = await ask(new BunAdapter(), setup, '/none');

    // Then
    expect(answer).toHaveProperty('text', expect.stringContaining('"statusCode":404'));
  });

  it('goes by the URL that middleware left, and shows the one that was sent', async () => {
    // When
    const actual = await ask(new BunAdapter(), rewriting, '/api/none');

    // Then
    expect(actual).toEqual(await ask(new NodeAdapter(), rewriting, '/api/none'));
  });
});

describe('A route added after init(), as on NodeAdapter', () => {
  it.each(['/api/files/a/meta', '/api/cats/me', '/elsewhere'])(
    'leaves %s to the controllers, if they have it',
    async (path) => {
      // Given
      const askLate = async (adapter: BunAdapter | NodeAdapter): Promise<unknown[]> => {
        const app = await NestFactory.create(FilesModule, adapter, { logger: false });

        app.setGlobalPrefix('api');
        await app.init();
        app.getHttpAdapter().get('/api/cats/me', show);
        app.getHttpAdapter().get('{*any}', show);
        await app.listen(0, '127.0.0.1');

        const response = await fetch(`${await app.getUrl()}${path}`);
        const answer = [response.status, await response.text()];

        await app.close();

        return answer;
      };

      // When
      const actual = await askLate(new BunAdapter());

      // Then
      expect(actual).toEqual(await askLate(new NodeAdapter()));
    },
  );
});

describe('A path without a route on BunAdapter', () => {
  it.each<[string, Setup]>([
    [
      'an escaped prefix',
      (app): void => {
        app.setGlobalPrefix('caf%C3%A9');
      },
    ],
    [
      'an escaped excluded path',
      (app): void => {
        app.setGlobalPrefix('api', { exclude: ['a%20b'] });
      },
    ],
  ])('starts with %s', async (_kind, setup) => {
    // When
    const answer = await ask(new BunAdapter(), setup, '/none');

    // Then
    expect(answer).toHaveProperty('text', 'Cannot GET /none');
  });

  it('leaves an answer of middleware that still calls next() alone', async () => {
    // Given
    const errors = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    // When
    const answer = await ask(new BunAdapter(), answering, '/other');
    const count = errors.mock.calls.length;

    errors.mockRestore();

    // Then
    expect(answer).toHaveProperty('text', 'done');
    expect(count).toBe(0);
  });
});

const begin = async (
  act: (response: BunHttpResponse, next: NextFunction) => void,
): Promise<string> => {
  const app = await NestFactory.create(PagesModule, new BunAdapter(), { logger: false });

  app.use((_request: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
    act(response, next);
  });

  await app.listen(0, '127.0.0.1');

  try {
    return await (await fetch(`${await app.getUrl()}/none`)).text();
  } catch (error) {
    return error instanceof Error ? 'cut' : 'odd';
  } finally {
    await app.close();
  }
};

describe('An answer that was begun by who passed the request on', () => {
  const wait = Number(Reflect.get(ResponseStream, 'silentMs'));
  const longest = TimeLimits.longestTakeMs;

  beforeAll(() => {
    Reflect.set(ResponseStream, 'silentMs', 250);
  });

  afterEach(() => {
    Reflect.set(TimeLimits, 'longestTakeMs', longest);
  });

  afterAll(() => {
    Reflect.set(ResponseStream, 'silentMs', wait);
  });

  it.each<[string, (response: BunHttpResponse) => void]>([
    [
      'its headers',
      (response): void => {
        response.flushHeaders();
      },
    ],
    [
      'a status',
      (response): void => {
        response.writeHead(200);
      },
    ],
    [
      'a part',
      (response): void => {
        response.write('part');
      },
    ],
  ])('is cut after %s when nobody goes on with it', async (_what, start) => {
    // When
    const outcome = await begin((response, next) => {
      start(response);
      next();
    });

    // Then
    expect(outcome).toBe('cut');
  });

  it('is cut in the end for a client that takes nothing', async () => {
    // Given
    const isClosed = Promise.withResolvers<boolean>();
    const app = await NestFactory.create(PagesModule, new BunAdapter(), { logger: false });

    Reflect.set(TimeLimits, 'longestTakeMs', 400);

    app.use((_request: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
      response.on('close', () => {
        isClosed.resolve(response.writableFinished);
      });

      response.write(Buffer.alloc(2e7));
      next();
    });

    await app.listen(0, '127.0.0.1');

    // When
    const client = connect(Number(new URL(await app.getUrl()).port), '127.0.0.1');

    client.on('error', () => undefined).write('GET /none HTTP/1.1\r\nHost: x\r\n\r\n');

    // Then
    expect(await isClosed.promise).toBeFalse();
    client.destroy();
    await app.close();
  });

  it('goes out whole to a client that pauses for longer than that', async () => {
    // Given
    const size = 2e7;
    const app = await NestFactory.create(PagesModule, new BunAdapter(), { logger: false });

    app.use((_request: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
      response.once('drain', () => response.end('last'));
      response.write(Buffer.alloc(size));
      next();
    });

    await app.listen(0, '127.0.0.1');

    // When
    const client = connect(Number(new URL(await app.getUrl()).port), '127.0.0.1');
    let received = 0;
    let tail = '';

    client.write('GET /none HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n');
    await once(client, 'readable');
    await Bun.sleep(600);

    client.on('data', (part: Buffer) => {
      received += part.length;
      tail = (tail + part.toString('latin1')).slice(-20);
    });

    await once(client, 'close');

    // Then
    expect(received).toBeGreaterThan(size);
    expect(tail).toContain('last');
    await app.close();
  });

  it.each([10_000, 0])('is left to the time limit of the application: %p', async (limit) => {
    // When
    const outcome = await begin((response, next) => {
      response.setTimeout(limit);
      response.write('a');
      next();
      setTimeout(() => response.end('b'), 600);
    });

    // Then
    expect(outcome).toBe('ab');
  });

  it('is cut whatever the time limit of the server', async () => {
    // Given
    const app = await NestFactory.create(PagesModule, new BunAdapter(), { logger: false });

    app.use((_request: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
      response.write('a');
      next();
    });

    await app.listen(0, '127.0.0.1');
    app.getHttpServer().setTimeout(60_000);

    // When
    const outcome = await fetch(`${await app.getUrl()}/none`)
      .then((response) => response.text())
      .catch(() => 'cut');

    // Then
    expect(outcome).toBe('cut');
    await app.close();
  });

  it.each([Number.NaN, -1])(
    'is cut when the time limit of the application is %p',
    async (limit) => {
      // When
      const outcome = await begin((response, next) => {
        response.setTimeout(limit);
        response.write('a');
        next();
      });

      // Then
      expect(outcome).toBe('cut');
    },
  );

  it('is left to a time limit that starts again with a part', async () => {
    // Given
    let count = 0;

    // When
    const outcome = await begin((response, next) => {
      response.setTimeout(400, () => {
        count++;

        if (count === 1) response.write('b');
        else response.end('c');
      });

      response.write('a');
      next();
    });

    // Then
    expect(outcome).toBe('abc');
  });

  it('is cut once the time limit of the application has passed without an end', async () => {
    // Given
    const tell = jest.fn();

    // When
    const outcome = await begin((response, next) => {
      response.setTimeout(20, tell);
      response.write('a');
      next();
    });

    // Then
    expect(outcome).toBe('cut');
    expect(tell).toHaveBeenCalledTimes(1);
  });

  it('goes out whole as long as parts come', async () => {
    // When
    const outcome = await begin((response, next) => {
      response.write('a');
      next();

      // For longer than the limit
      const parts = Array.from({ length: 12 }, () => 'b');

      const timer = setInterval(() => {
        const part = parts.shift();

        if (part === undefined) {
          clearInterval(timer);
          response.end('e');
        } else response.write(part);
      }, 30);
    });

    // Then
    expect(outcome).toBe(`a${'b'.repeat(12)}e`);
  });
});

it.each<[string, () => BunAdapter | NodeAdapter]>([
  ['BunAdapter', (): BunAdapter => new BunAdapter()],
  ['NodeAdapter', (): NodeAdapter => new NodeAdapter()],
])('keeps the route that has passed a request on for its 404 on %s', async (_name, create) => {
  // Given
  const seen: unknown[] = [];

  const setup: Setup = (app) => {
    app.use((request: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
      response.on('finish', () => seen.push(request.route?.path));
      next();
    });

    app
      .getHttpAdapter()
      .get('/passed/:id', (_request: unknown, _response: unknown, ...[next]: unknown[]) => {
        if (typeof next === 'function') next();
      });
  };

  // When
  const answer = await ask(create(), setup, '/passed/1');

  // Then
  expect(answer).toHaveProperty('status', 404);
  expect(seen).toEqual(['/passed/:id']);
});

describe('A wildcard route without a slash, as on NodeAdapter', () => {
  it.each(['{*any}', '*any'])('runs %s once for "/", under its own path', async (route) => {
    // Given
    const seen: unknown[] = [];

    const adapter = new BunAdapter();

    const setup: Setup = () => {
      adapter.get(route, (request, _response, next) => {
        seen.push(request.route?.path);
        next();
      });
    };

    // When
    await ask(adapter, setup, '/');

    // Then
    expect(seen).toEqual([route]);
  });

  it.each(
    ['{*any}', '*any', '/{*any}'].flatMap((route) =>
      ['/', '/a', '/a/b', '/a/b/', '/a%20b/c'].map((path) => [route, path]),
    ),
  )('gives %s of %s', async (route, path) => {
    // Given
    const setup: Setup = (app) => {
      app.getHttpAdapter().get(route, show);
    };

    // When
    const actual = await ask(new BunAdapter(), setup, path);

    // Then
    expect(actual).toEqual(await ask(new NodeAdapter(), setup, path));
  });

  it.each([undefined, '/api/page'])(
    'asks the filters after next("router") in middleware on the path %p',
    async (path) => {
      // Given
      const setup: Setup = (app) => {
        app.setGlobalPrefix('api');

        if (path === undefined) app.use(leaveRouter);
        else app.use(path, leaveRouter);
      };

      // When
      const answer = await ask(new BunAdapter(), setup, '/api/page');

      // Then
      expect(answer).toHaveProperty('text', expect.stringContaining('"statusCode":404'));
    },
  );
});
