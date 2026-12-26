import type { ArgumentsHost, MiddlewareConsumer, NestModule } from '@nestjs/common';
import { Controller, Get, Module, RequestMethod } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NodeAdapter } from '@nestjs/platform-node';

import request from 'supertest';

import { BunAdapter } from '../src/adapters/bun.adapter.ts';
import type { BunHttpRequest, BunHttpResponse, NestBunApplication } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';
import type { NextFunction } from '../src/types/route.ts';

const handled = jest.fn();

@Module({})
class EmptyModule {}

@Controller()
class UsersController {
  @Get('users/:id')
  public find(): string {
    handled();

    return 'found';
  }
}

const readParams = async (
  adapter: BunAdapter | NodeAdapter,
  path: string,
  url: string,
): Promise<unknown> => {
  const app = await NestFactory.create(EmptyModule, adapter, { logger: false });

  app.use(path, ({ params }: BunHttpRequest, response: BunHttpResponse) => {
    response.end(JSON.stringify(params));
  });

  await app.listen(0, Loopback.host);

  const response = await fetch(`${await app.getUrl()}${url}`);
  const seen = await response.text();

  await app.close();

  return seen;
};

describe('Mounted middleware on BunAdapter', () => {
  let app: NestBunApplication;
  let seen: string[][];

  const save = (incoming: BunHttpRequest, _response: unknown, next: NextFunction): void => {
    seen.push([incoming.baseUrl, incoming.url, incoming.originalUrl]);
    next();
  };

  const start = async (
    configure: (consumer: MiddlewareConsumer) => void = () => undefined,
  ): Promise<void> => {
    @Module({ controllers: [UsersController] })
    class MountModule implements NestModule {
      public configure(consumer: MiddlewareConsumer): void {
        configure(consumer);
      }
    }

    app = await NestFactory.create<NestBunApplication>(MountModule, new BunAdapter(), {
      logger: false,
    });
  };

  const visit = async (url: string): Promise<string[][]> => {
    await app.init();
    await request(app.getHttpServer()).get(url);

    return seen;
  };

  beforeEach(() => {
    seen = [];
    handled.mockReset();
  });

  afterEach(async () => {
    await app.close();
  });

  it.each([
    '*rest',
    '{*rest}',
    '*rest/',
    '{*rest}/',
    '/*rest',
    '/{*rest}',
    '{/}*rest',
    '{cats/}*rest',
    '{{*rest}}',
  ])('gives middleware on "%s" the params of NodeAdapter', async (path) => {
    await start();

    for (const url of ['/', '/a', '/a/b', '/a/b/']) {
      // oxlint-disable-next-line no-await-in-loop -- one after another, as each starts two applications
      expect(await readParams(new BunAdapter(), path, url)).toBe(
        // oxlint-disable-next-line no-await-in-loop -- as above
        await readParams(new NodeAdapter(), path, url),
      );
    }
  });

  it.each([
    ['/users', '/users/7?a=/b', ['/users', '/7?a=/b']],
    ['/users', '/users?a=1', ['/users', '/?a=1']],
    ['/users', '/users/', ['/users', '/']],
    ['/users/', '/users/7/', ['/users', '/7/']],
    ['/users', '/%75sers/a%2Fb', ['/users', '/a%2Fb']],
    ['/a b', '/a%20b/7', ['/a b', '/7']],
    ['/:tenant', '/a%2Fb%5C%0A/7', ['/a%2Fb%5C%0A', '/7']],
    [['/cats', '/users', '/users/:id'], '/users/7', ['/users', '/7']],
    ['/users', '/users//evil.example', ['/users', '//evil.example']],
    ['/users', '/users/7//evil.example', ['/users', '/7//evil.example']],
    ['/', '/users/7', ['', '/users/7']],
    ['//', '/users/7', ['', '/users/7']],
    [['', '/cats'], '/users/7', ['', '/users/7']],
    [[['/cats', '/users']], '/users/7', ['/users', '/7']],
    ['{/:tenant}/users', '/users/users/7', ['/users/users', '/7']],
    ['/{index.html}', '/', ['', '/']],
    ['/{index.html}', '/index.html', ['/index.html', '/']],
    ['/{*rest}', '/users/7', ['/users/7', '/']],
    ['*rest', '/users/7', ['/users/7', '/']],
    ['*rest', '/', ['', '/']],
    ['users', '/users/7', ['/users', '/7']],
    ['\\/users', '/users/7', ['/users', '/7']],
    ['\\/users/*rest/edit', '/users/7/edit', ['/users/7/edit', '/']],
    [':id', '/users', ['/users', '/']],
    ['users/*rest/edit', '/users/7/edit', ['/users/7/edit', '/']],
    ['*rest/', '/', ['', '/']],
    ['{/}*rest', '/', ['', '/']],
    ['{cats/}*rest', '/', ['', '/']],
    ['{{*rest}}', '/', ['', '/']],
    ['{a/}{b/}{c/}{d/}{e/}{f/}*rest', '/', ['', '/']],
    [['*rest', '/cats'], '/?a=1', ['', '/?a=1']],
    ['{/:tenant}', '/users/7', ['/users', '/7']],
  ])('mounts on %j for %s', async (path, url, expected) => {
    // Given
    await start();
    app.use(path, save);

    // When / Then
    expect(await visit(url)).toEqual([[...expected, url]]);
  });

  it.each([
    ['one function', save],
    ['a list of functions', [save]],
  ])('runs %s for no request below an empty list of paths', async (_what, handlers) => {
    // Given
    await start();
    app.use([], handlers);

    // When / Then
    expect(await visit('/users/7')).toEqual([]);
    expect(handled).toHaveBeenCalledTimes(1);
    expect(await visit('/')).toEqual([]);
  });

  it.each([
    { what: 'alone', paths: [[]] },
    { what: 'before a path', paths: [[], '/admin'] },
    { what: 'deeper', paths: ['/admin', ['/users', []]] },
    { what: 'with a hole', paths: Object.assign([], { length: 1 }) },
  ])('refuses an empty list $what, which could mean all paths or none', async ({ paths }) => {
    // Given
    await start();

    const adapter: BunAdapter = app.getHttpAdapter().getInstance();

    // Then
    expect(() => {
      adapter.use(paths, save);
    }).toThrow('an empty list among its paths');
  });

  it('runs a list of functions, also one with a hole', async () => {
    // Given
    await start();

    const functions = Array.from<unknown>({ length: 2 });

    functions[1] = save;
    Reflect.deleteProperty(functions, 0);
    app.use(functions);

    // When / Then
    expect(await visit('/users/7')).toHaveLength(1);
  });

  it('hides no part of the path from a check, however it is spelled', async () => {
    // Given
    await start((consumer) =>
      consumer
        .apply((incoming: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
          if (incoming.baseUrl === '/users') response.status(401).end();
          else next();
        })
        .forRoutes('users', 'cats'),
    );

    await app.init();

    // When
    const answer = await request(app.getHttpServer()).get('/%75sers/7');

    // Then
    expect(answer.status).toBe(401);
    expect(handled).not.toHaveBeenCalled();
  });

  it.each<[string, (url: string) => string, string]>([
    ['cuts the query', (url): string => url.replace('?a=1', ''), '/users//7'],
    ['joins slashes', (url): string => url.replaceAll(/\/{2,}/g, '/'), '/users/7?a=1'],
    ['puts something before it', (url): string => `/v2${url}`, '/users/v2//7?a=1'],
    ['sets another', (): string => '/9', '/users/9'],
  ])('takes the URL of middleware that %s behind two slashes', async (_what, change, expected) => {
    // Given
    await start();

    app.use('/users', (incoming: BunHttpRequest, _response: unknown, next: NextFunction) => {
      incoming.url = change(incoming.url);
      next();
    });

    app.use(save);

    // When / Then
    expect(await visit('/users//7?a=1')).toEqual([['', expected, '/users//7?a=1']]);
  });

  it.each<[string, string, (incoming: BunHttpRequest) => string, string]>([
    ['its URL', '/users//evil.example', ({ url }): string => url, '/.//evil.example'],
    ['its path', '/users//evil.example?a=1', ({ path }): string => path, '/.//evil.example'],
    ['a part', '/users//evil.example/', ({ url }): string => url.slice(0, -1), '/.//evil.example'],
    [
      'what was its URL',
      '/users//evil.example',
      (incoming): string => {
        const { url } = incoming;

        incoming.url = '/ok';

        return url;
      },
      '/.//evil.example',
    ],
    ['another site', '/users', (): string => '//cdn.example/new', '//cdn.example/new'],
    ['another site', '/users/proxy/https://x', (): string => '//cdn.example/', '//cdn.example/'],
    ['another site below', '/users/7', (): string => '//cdn.example/', '//cdn.example/'],
  ])('redirects to %s for %s', async (_what, url, pick, expected) => {
    // Given
    await start();

    app.use('/users', (incoming: BunHttpRequest, response: BunHttpResponse) => {
      response.redirect(pick(incoming));
    });

    await app.init();

    // When
    const { headers } = await request(app.getHttpServer()).get(url);

    // Then
    expect(headers['location']).toBe(expected);
  });

  it('keeps a redirect on the site also when the application has made the slashes', async () => {
    // Given
    await start();

    app.use((incoming: BunHttpRequest, _response: unknown, next: NextFunction) => {
      incoming.url = decodeURIComponent(incoming.url);
      next();
    });

    app.use('/users', (incoming: BunHttpRequest, response: BunHttpResponse) => {
      response.redirect(incoming.url);
    });

    await app.init();

    // When
    const { headers } = await request(app.getHttpServer()).get('/users/%2Fevil.example');

    // Then
    expect(headers['location']).toBe('/.//evil.example');
  });

  it('escapes a backslash in the path of middleware, which a browser takes for a slash', async () => {
    // Given
    await start();

    app.use((incoming: BunHttpRequest, _response: unknown, next: NextFunction) => {
      incoming.url = decodeURIComponent(incoming.url);
      next();
    });

    app.use('/:tenant', save);

    // When / Then
    expect(await visit('/%5Cevil.example/7')).toEqual([
      ['/%5Cevil.example', '/7', '/%5Cevil.example/7'],
    ]);
  });

  it.each([
    ['/users', '/usersonly'],
    ['/users', '/cats/users'],
    [['/'], '/users/7'],
    ['/{index.html}', '/users/7'],
    [['/cats', '/{.:ext}'], '/users/7'],
  ])('does not run on %j for %s', async (path, url) => {
    // Given
    await start();
    app.use(path, save);

    // When / Then
    expect(await visit(url)).toEqual([]);
  });

  it('mounts on a plain string of forRoutes(), but not on a path with a method', async () => {
    // Given
    await start((consumer) => {
      consumer.apply(save).forRoutes('users');

      // Nest runs one function once per request, so this is another one
      consumer
        .apply((...args: Parameters<typeof save>) => {
          save(...args);
        })
        .forRoutes({ path: 'users/:id', method: RequestMethod.GET });
    });

    // When / Then
    expect(await visit('/users/7')).toEqual([
      ['/users', '/7', '/users/7'],
      ['', '/users/7', '/users/7'],
    ]);
  });

  it('gives the whole URL back to the middleware and the route after it', async () => {
    // Given
    await start();

    app.use('/users', async (_request: unknown, _response: unknown, next: NextFunction) => {
      await Bun.sleep(1);
      next();
    });

    app.use(save);

    // When / Then
    expect(await visit('/users/7')).toEqual([['', '/users/7', '/users/7']]);
    expect(handled).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      'next(error)',
      (_request: unknown, _response: unknown, next: NextFunction): void => {
        next(new TypeError('refused'));
      },
    ],
    [
      'a throw',
      (): void => {
        throw new TypeError('refused');
      },
    ],
    ['a rejection', (): Promise<void> => Promise.reject(new TypeError('refused'))],
    [
      'next() and an error of the route',
      (_request: unknown, _response: unknown, next: NextFunction): void => {
        next();
      },
    ],
  ])('gives the whole URL back to an exception filter after %s', async (_case, middleware) => {
    // Given
    await start();

    handled.mockImplementation(() => {
      throw new TypeError('refused');
    });

    // Reading the body first leaves nothing after the middleware but the route
    app.useBodyParser('json');
    app.use('/users', middleware);

    app.useGlobalFilters({
      catch: (_error: unknown, host: ArgumentsHost): void => {
        const http = host.switchToHttp();

        save(http.getRequest(), undefined, () => {
          http.getResponse<BunHttpResponse>().end();
        });
      },
    });

    // When / Then
    expect(await visit('/users/7')).toEqual([['', '/users/7', '/users/7']]);
  });

  it('compares the whole URL with excluded routes', async () => {
    // Given
    await start((consumer) => consumer.apply(save).exclude('public', 'users/8').forRoutes('users'));

    // When / Then
    await visit('/users/8');
    expect(await visit('/users/public')).toEqual([['/users', '/public', '/users/public']]);
  });

  it('runs no more middleware once one has failed after its next()', async () => {
    // Given
    const last = jest.fn();

    await start();

    app.use((_request: unknown, _response: unknown, next: NextFunction) => {
      next();

      throw new TypeError('late');
    });

    app.use(async (_request: unknown, _response: unknown, next: NextFunction) => {
      await Bun.sleep(1);
      next();
    });

    app.use('/users', () => {
      last();
    });

    // When
    await visit('/users/7');
    await Bun.sleep(10);

    // Then
    expect(last).not.toHaveBeenCalled();
  });

  it('keeps the URLs of concurrent requests apart', async () => {
    // Given
    await start();

    app.use('/users', async (incoming: BunHttpRequest, _response: unknown, next: NextFunction) => {
      const { url } = incoming;

      await Bun.sleep(1);
      seen.push([url, incoming.url, incoming.originalUrl]);
      next();
    });

    await app.listen(0, Loopback.host);

    const origin = await app.getUrl();
    const ids = Array.from({ length: 50 }, (_, index) => String(index));

    // When
    await Promise.all(ids.map((id) => fetch(`${origin}/users/${id}`)));

    // Then
    expect(seen.toSorted(([one], [two]) => (one ?? '').localeCompare(two ?? ''))).toEqual(
      ids
        .map((id) => [`/${id}`, `/${id}`, `/users/${id}`])
        .toSorted(([one], [two]) => (one ?? '').localeCompare(two ?? '')),
    );
  });
});
