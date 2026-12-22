import { AsyncLocalStorage } from 'node:async_hooks';

import type { ArgumentsHost, MiddlewareConsumer, NestModule } from '@nestjs/common';
import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Module,
  Param,
  Post,
  RequestMethod,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import request from 'supertest';

import { BunAdapter } from '../src/adapters/bun.adapter.ts';
import type { BunHttpRequest, BunHttpResponse, NestBunApplication } from '../src/index.ts';
import type { NextFunction } from '../src/types/route.ts';

const storage = new AsyncLocalStorage<string>();
const handled = jest.fn();

@Controller()
class EchoController {
  @Get('users/:id')
  public async find(@Param('id') id: string): Promise<unknown> {
    handled();
    await Bun.sleep(1);

    return { id, stored: storage.getStore() };
  }

  @Post('echo')
  public echo(@Body() body: unknown): unknown {
    handled();

    return { body, stored: storage.getStore() };
  }
}

@Module({ controllers: [EchoController] })
class EchoModule {}

describe('app.use() on BunAdapter', () => {
  let app: NestBunApplication;

  beforeEach(async () => {
    handled.mockReset();

    app = await NestFactory.create<NestBunApplication>(EchoModule, new BunAdapter(), {
      logger: false,
    });
  });

  afterEach(async () => {
    await app.close();
  });

  it('runs middleware in order, before the route', async () => {
    // Given
    const calls: string[] = [];

    app.use((_request: BunHttpRequest, _response: BunHttpResponse, next: NextFunction) => {
      calls.push('first');
      next();
    });

    app.use(async (_request: BunHttpRequest, _response: BunHttpResponse, next: NextFunction) => {
      await Bun.sleep(1);
      calls.push('second');
      next();
    });

    handled.mockImplementation(() => calls.push('route'));
    await app.init();

    // When
    await request(app.getHttpServer()).get('/users/7');

    // Then
    expect(calls).toEqual(['first', 'second', 'route']);
  });

  it('reads the body where the first parser was added', async () => {
    // Given
    const bodies: unknown[] = [];

    const saveBody = (incoming: BunHttpRequest, _response: unknown, next: NextFunction): void => {
      bodies.push(incoming.body);
      next();
    };

    app.use(saveBody);
    app.useBodyParser('json');
    app.use(saveBody);
    await app.init();

    // When
    const response = await request(app.getHttpServer()).post('/echo').send({ name: 'John' });

    // Then
    expect(bodies).toEqual([undefined, { name: 'John' }]);
    expect(response.body).toEqual({ body: { name: 'John' } });
  });

  it('gives middleware for every path no parameters, as it has none', async () => {
    // Given
    const params: unknown[] = [];

    app.use((incoming: BunHttpRequest, _response: unknown, next: NextFunction) => {
      params.push(incoming.params);
      next();
    });

    await app.init();

    // When
    const response = await request(app.getHttpServer()).get('/users/7');

    // Then
    expect(params).toEqual([{}]);
    expect(response.body).toEqual({ id: '7' });
  });

  it('answers without the route when middleware does not call next()', async () => {
    // Given
    app.use((_request: BunHttpRequest, response: BunHttpResponse) => {
      response.statusCode = HttpStatus.UNAUTHORIZED;
      response.end();
    });

    await app.init();

    // When
    const response = await request(app.getHttpServer()).get('/users/7');

    // Then
    expect(response.status).toBe(HttpStatus.UNAUTHORIZED);
    expect(handled).not.toHaveBeenCalled();
  });

  it('runs for a path no route matches, but not for one that cannot be decoded', async () => {
    // Given
    const seen: string[] = [];

    app.use((incoming: BunHttpRequest, _response: unknown, next: NextFunction) => {
      seen.push(incoming.url);
      next();
    });

    await app.init();

    // When
    const missing = await request(app.getHttpServer()).get('/missing');
    const malformed = await request(app.getHttpServer()).get('/%FF');

    // Then
    expect(missing.status).toBe(HttpStatus.NOT_FOUND);
    expect(malformed.status).toBe(HttpStatus.BAD_REQUEST);
    expect(seen).toEqual(['/missing']);
  });

  it.each([
    ['a rejection without a reason', (): Promise<void> => Promise.reject()],
    [
      'an error after next(), while the next middleware still waits',
      (_request: unknown, _response: unknown, next: NextFunction): void => {
        next();

        throw new TypeError('late');
      },
    ],
    [
      'an error, then next()',
      (_request: unknown, _response: unknown, next: NextFunction): void => {
        next(new TypeError('refused'));
        next();
      },
    ],
  ])('never lets a request reach the route after %s', async (_case, middleware) => {
    // Given
    app.use(middleware);

    app.use(async (_request: unknown, _response: unknown, next: NextFunction) => {
      await Bun.sleep(5);
      next();
    });

    await app.init();

    // When
    const response = await request(app.getHttpServer()).get('/users/7');

    // Outlasts the second middleware, which goes on after the answer
    await Bun.sleep(20);

    // Then
    expect(response.status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(handled).not.toHaveBeenCalled();
  });

  it('runs the rest once, however often next() is called', async () => {
    // Given
    app.use((_request: unknown, _response: unknown, next: NextFunction) => {
      next();
      next();
    });

    await app.init();

    // When
    await request(app.getHttpServer()).get('/users/7');

    // Then
    expect(handled).toHaveBeenCalledTimes(1);
  });

  it('runs no other middleware after an error', async () => {
    // Given
    const second = jest.fn();

    app.use((_request: unknown, _response: unknown, next: NextFunction) => {
      next(new TypeError('refused'));
      next();
    });

    app.use(() => {
      second();
    });

    await app.init();

    // When
    await request(app.getHttpServer()).get('/users/7');

    // Then
    expect(second).not.toHaveBeenCalled();
  });

  it('gives each of many concurrent requests its own data', async () => {
    // Given
    app.use((incoming: BunHttpRequest, _response: unknown, next: NextFunction) => {
      storage.run(incoming.url, next);
    });

    await app.listen(0);

    const origin = await app.getUrl();
    const ids = Array.from({ length: 50 }, (_, index) => String(index));

    // When
    const found = await Promise.all(
      ids.map(async (id) => (await fetch(`${origin}/users/${id}`)).json()),
    );

    const posted = await Promise.all(
      ids.map(async (id) => {
        const response = await fetch(`${origin}/echo?${id}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id }),
        });

        return response.json();
      }),
    );

    // Then
    expect(found).toEqual(ids.map((id) => ({ id, stored: `/users/${id}` })));
    expect(posted).toEqual(ids.map((id) => ({ body: { id }, stored: `/echo?${id}` })));
  });
});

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
    @Module({ controllers: [EchoController] })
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
    ['/users', '/users/7?a=/b', ['/users', '/7?a=/b']],
    ['/users', '/users?a=1', ['/users', '/?a=1']],
    ['/users', '/users/', ['/users', '/']],
    ['/users/', '/users/7/', ['/users', '/7/']],
    ['/users', '/%75sers/a%2Fb', ['/%75sers', '/a%2Fb']],
    ['/users/:id', '/users/7/posts//8', ['/users/7', '/posts//8']],
    [['/cats', '/users', '/users/:id'], '/users/7', ['/users', '/7']],
    ['/', '/users/7', ['', '/users/7']],
    [[], '/users/7', ['', '/users/7']],
    ['//', '/users/7', ['', '/users/7']],
    [['', '/cats'], '/users/7', ['', '/users/7']],
    [[['/cats', '/users']], '/users/7', ['/users', '/7']],
    ['{/:tenant}/users', '/users/users/7', ['/users/users', '/7']],
  ])('mounts on %j for %s', async (path, url, expected) => {
    // Given
    await start();
    app.use(path, save);

    // When / Then
    expect(await visit(url)).toEqual([[...expected, url]]);
  });

  it.each([
    ['/users', '/usersonly'],
    ['/users', '/cats/users'],
    [['/'], '/users/7'],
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

    await app.listen(0);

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

describe('MiddlewareConsumer on BunAdapter', () => {
  let app: NestBunApplication;
  let seen: { url: string; params: unknown }[];

  const save = (incoming: BunHttpRequest, _response: unknown, next: NextFunction): void => {
    seen.push({ url: incoming.originalUrl, params: { ...incoming.params } });
    next();
  };

  const listen = async (
    configure: (consumer: MiddlewareConsumer) => void,
    prefix = '',
  ): Promise<void> => {
    @Module({ controllers: [EchoController] })
    class ConfiguredModule implements NestModule {
      public configure(consumer: MiddlewareConsumer): void {
        configure(consumer);
      }
    }

    app = await NestFactory.create<NestBunApplication>(ConfiguredModule, new BunAdapter(), {
      logger: false,
    });

    app.setGlobalPrefix(prefix);
    await app.init();
  };

  const visit = async (...urls: string[]): Promise<string[]> => {
    await Promise.all(urls.map((url) => request(app.getHttpServer()).get(url)));

    // They may finish in any order
    return seen.map(({ url }) => url).toSorted((one, two) => urls.indexOf(one) - urls.indexOf(two));
  };

  beforeEach(() => {
    seen = [];
    handled.mockReset();
  });

  afterEach(async () => {
    await app.close();
  });

  it('runs for the routes of a controller, however their path is written', async () => {
    // Given
    await listen((consumer) => consumer.apply(save).forRoutes(EchoController));

    // When
    const urls = await visit('/users/7', '/users/7/', '/%75sers/7', '/users/7?a=1', '/cats');

    // Then
    expect(urls).toEqual(['/users/7', '/users/7/', '/%75sers/7', '/users/7?a=1']);
    expect(handled).toHaveBeenCalledTimes(4);
  });

  it('covers the sub-paths of a plain string, but not a longer name', async () => {
    // Given
    await listen((consumer) => consumer.apply(save).forRoutes('users'));

    // When
    const urls = await visit('/users', '/users/7', '/users/7/posts', '/usersonly', '/cats');

    // Then
    expect(urls).toEqual(['/users', '/users/7', '/users/7/posts']);
  });

  it('covers a path without its final "/", as the route answers there too', async () => {
    // Given
    await listen((consumer) => consumer.apply(save).forRoutes('users/:id/'));

    // When / Then
    expect(await visit('/users/7', '/users/7/')).toEqual(['/users/7', '/users/7/']);
  });

  it('never gives middleware the parameters of another one', async () => {
    // Given
    await listen((consumer) =>
      consumer.apply(save).forRoutes({ path: 'users/:other', method: RequestMethod.POST }, '/'),
    );

    // When
    await visit('/users/7');

    // Then
    expect(seen).toEqual([{ url: '/users/7', params: {} }]);
  });

  it('covers only the path itself and its method when given a method', async () => {
    // Given
    await listen((consumer) =>
      consumer
        .apply(save)
        .forRoutes(
          { path: 'users/:id', method: RequestMethod.GET },
          { path: 'cats', method: RequestMethod.POST },
        ),
    );

    // When
    const urls = await visit('/users/7', '/users/7/posts', '/cats');

    // Then
    expect(urls).toEqual(['/users/7']);
  });

  it('covers a global prefix itself and everything below it', async () => {
    // Given
    await listen((consumer) => consumer.apply(save).forRoutes('*'), 'api');

    // When / Then
    expect(await visit('/api', '/api/users/7', '/apis')).toEqual(['/api', '/api/users/7']);
  });

  it('leaves out excluded routes', async () => {
    // Given
    await listen((consumer) => consumer.apply(save).exclude('users/8').forRoutes(EchoController));

    // When / Then
    expect(await visit('/users/7', '/users/8', '/users/8/')).toEqual(['/users/7']);
  });

  it('gives middleware the parameters of its path and the route its own', async () => {
    // Given
    await listen((consumer) =>
      consumer.apply(save).forRoutes({ path: ':kind/:name', method: RequestMethod.GET }),
    );

    // When
    const response = await request(app.getHttpServer()).get('/users/7');

    // Then
    expect(seen).toEqual([{ url: '/users/7', params: { kind: 'users', name: '7' } }]);
    expect(response.body).toEqual({ id: '7' });
  });

  it('sees the parsed body', async () => {
    // Given
    const bodies: unknown[] = [];

    await listen((consumer) =>
      consumer
        .apply((incoming: BunHttpRequest, _response: unknown, next: NextFunction) => {
          bodies.push(incoming.body);
          next();
        })
        .forRoutes(EchoController),
    );

    // When
    await request(app.getHttpServer()).post('/echo').send({ name: 'John' });

    // Then
    expect(bodies).toEqual([{ name: 'John' }]);
  });
});
