import type { INestApplication } from '@nestjs/common';
import { Controller, Get, Module, Next, Param, Req, RequestMethod } from '@nestjs/common';
import type { RequestHandler } from '@nestjs/common/internal';
import { NestFactory } from '@nestjs/core';
import { NodeAdapter } from '@nestjs/platform-node';

import { BunAdapter } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';
import type { NextFunction } from '../src/types/route.ts';

interface Passing {
  params: Record<string, unknown>;
}

@Controller()
class PagesController {
  @Get('numbers/:id')
  public toNumber(@Req() request: Passing, @Next() next: NextFunction): void {
    request.params['id'] = Number(request.params['id']);
    next();
  }

  @Get('numbers/:id')
  public tellNumber(@Req() request: Passing): object {
    return request.params;
  }

  @Get('replaced/:id')
  public replace(@Req() request: Passing, @Next() next: NextFunction): void {
    request.params = { id: 'another' };
    next();
  }

  @Get('replaced/:id')
  public tellReplaced(@Req() request: Passing): object {
    return request.params;
  }

  @Get('renamed/:one')
  public pass(@Req() request: Passing, @Next() next: NextFunction): void {
    request.params['one'] = 'changed';
    next();
  }

  @Get('renamed/:two')
  public tellRenamed(@Req() request: Passing): object {
    return request.params;
  }

  @Get('*path')
  public serve(@Param() params: object): object {
    return params;
  }
}

@Module({ controllers: [PagesController] })
class PagesModule {}

@Module({})
class EmptyModule {}

const ask = async (origin: string, path: string): Promise<string> =>
  (await fetch(`${origin}${path}`)).text();

const add: RequestHandler<Passing> = (request, _response, next) => {
  request.params['added'] = 'by the first';
  next?.();
};

const tellParams = (request: Passing, response: { end(text: string): void }): void => {
  response.end(JSON.stringify(request.params));
};

describe('Paths of routes and middleware, as on NodeAdapter', () => {
  const apps: INestApplication[] = [];

  const start = async (adapter: BunAdapter | NodeAdapter, path?: string): Promise<string> => {
    const app = await NestFactory.create(PagesModule, adapter, { logger: false });

    apps.push(app);

    if (path !== undefined) {
      app.use(path, (_request: unknown, response: { end(text: string): void }) => {
        response.end('middleware');
      });
    }

    await app.listen(0, Loopback.host);

    return app.getUrl();
  };

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
  });

  it.each([
    '/app/{index.html}',
    '/app/{:page.html}',
    '/app/{:page}',
    '/app/{*rest}',
    '/app/{:lang}/{*path}',
    '/app/{:lang}/{:page}',
    '/{:a}/{*rest}',
    '{/:lang}/{index.html}',
    '{/:lang}',
    '{/:lang}/',
    '{/:lang}/app',
    '/app{/index.html}',
    '/:any/{index.html}',
    '/:user@:host/{*path}',
    '/:user@:host{/*path}',
    '/:user@:host',
    '/app/',
    '/{index.html}',
  ])('runs middleware on %s for the same requests', async (pattern) => {
    // Given
    const [bun, node] = await Promise.all([
      start(new BunAdapter(), pattern),
      start(new NodeAdapter(), pattern),
    ]);

    const paths = [
      '/',
      '/app',
      '/app/',
      '/app//',
      '/app//a',
      '/app/index.html',
      '/app/index.html/a',
      '/app/users',
      '/app/users/',
      '/app/users/1',
      '/other/index.html',
      '/tom@site',
      '/tom@site/',
      '/tom@site/a',
      '/tom%40site',
      '/tom%40site/',
      '/tom%40site/a',
    ];

    // When
    const runs = await Promise.all(
      paths.map(async (path) => [
        path,
        await ask(bun, path),
        (await ask(node, path)) === 'middleware',
      ]),
    );

    // Then: never less than on Node, which would let a request past a guard
    const missed = runs.filter(([, actual, isRun]) => isRun === true && actual !== 'middleware');
    const added = runs.filter(([, actual, isRun]) => isRun === false && actual === 'middleware');

    expect(missed).toEqual([]);
    expect(added.map(([path]) => path)).toEqual([]);
  });

  it.each([
    ['/a/:id', '/a/:id', '/a/5'],
    ['/a/*rest', '/a/*rest', '/a/b/c'],
    ['*rest', '*rest', '/a/b'],
    ['*rest', '/*rest', '/a/b'],
    ['/{*rest}', '/{*rest}', '/a/b'],
    ['/a/:name.:ext', '/a/:name{.:locale}.:ext', '/a/b.c.d'],
    ['/a/:user@:host', '/a/:user@:host', '/a/tom@site'],
    ['/a/:name{.:ext}', '/a/:name{.:ext}', '/a/.env'],
    ['/a{/:id}', '/a{/:id}', '/a/5'],
    ['/a/:id', '/a/:other', '/a/5'],
    ['/a/:id', '/:a/:id', '/a/5'],
    ['/a/:id/', '/a/:id/', '/a/5'],
    ['/a/:id/', '/a/:id/', '/a/5/'],
    ['/a/:id', '/a/:id/', '/a/5'],
    ['/a/:id/', '/a/:id', '/a/5'],
    ['/a/:id{@:host}', '/a/:id{@:host}', '/a/b'],
    ['/:x{.:y}', '/:x{.:y}', '/x.'],
    ['/', '/', '/'],
    ['/t/:x{b}', '/t/:x{b}', '/t/5'],
    ['/t/:x/a\\(', '/t/:x/a\\(', '/t/5/a('],
    ['/things\\:batch/:id', '/things\\:batch/:id', '/things:batch/5'],
    ['/v1\\.0/:id', '/v1\\.0/:id', '/v1.0/5'],
    ['/t/:x\\~', '/t/:x\\~', '/t/5~'],
    ['/t/:x/a\\*', '/t/:x/a\\*', '/t/5/a*'],
    ['/f/:name\\.json', '/f/:name\\.json', '/f/a.json'],
    ['/f/:name\\.:ext', '/f/:name\\.:ext', '/f/a.b'],
    ['/f/:one\\-:two', '/f/:one\\-:two', '/f/a-b'],
    ['/f/:name.:ext', '/f/:name.:ext', '/f/a.b'],
    ['/f/:name.:ext', '/f/:name.:ext', '/f/.env'],
    ['/f/:one-:two', '/f/:one-:two', '/f/a-b'],
    ['/f/user-:id', '/f/user-:id', '/f/user-5'],
    ['/f/:id~', '/f/:id~', '/f/5~'],
    ['/f/:a@:b.:c', '/f/:a@:b.:c', '/f/1@2.3'],
    ['/a/:id{/:user@:host}', '/a/:id{/:user@:host}', '/a/5'],
    ['/files{/:user@:host}/:id', '/files{/:user@:host}/:id', '/files/5'],
    ['/a/:id{/:x@:y}', '/a/:id{/:x@:y}', '/a/5'],
  ])('gives the handlers of %s and %s their params', async (first, second, path) => {
    // Given
    const tell = async (adapter: BunAdapter | NodeAdapter): Promise<string> => {
      const app = await NestFactory.create(EmptyModule, adapter, { logger: false });

      apps.push(app);

      const routes = app.getHttpAdapter();

      routes.get(first, add);

      routes.get(second, (request: Passing, response: { end(text: string): void }) => {
        response.end(JSON.stringify(request.params));
      });

      await app.listen(0, Loopback.host);

      return ask(await app.getUrl(), path);
    };

    // When
    const [bun, node] = await Promise.all([tell(new BunAdapter()), tell(new NodeAdapter())]);

    // Then
    expect(bun).toBe(node);
  });

  it.each([
    ['/app', '/app/{:page}/', '/app/'],
    ['/app', '/app/{:a}/{:b}/', '/app/'],
    ['/app/{:x}', '/app/{:a}/{:b}/', '/app//'],
    ['/:area', '/app/{:page}/', '/app/'],
    ['/x/a%b', '/x/{a%25b/}', '/x/a%25b/'],
  ])('asks exact middleware on %s before a route on %s', async (guarded, route, path) => {
    // Given
    const guard = async (adapter: BunAdapter | NodeAdapter): Promise<number> => {
      const app = await NestFactory.create(EmptyModule, adapter, { logger: false });

      apps.push(app);

      const routes = app.getHttpAdapter();

      const middleware: unknown = await routes.createMiddlewareFactory(RequestMethod.GET);

      Reflect.apply(Object(middleware), undefined, [
        guarded,
        (_request: unknown, response: { statusCode: number; end(): void }): void => {
          response.statusCode = 401;
          response.end();
        },
      ]);

      routes.get(route, (_request: unknown, response: { end(): void }) => {
        response.end();
      });

      await app.listen(0, Loopback.host);

      return (await fetch(`${await app.getUrl()}${path}`)).status;
    };

    // When
    const statuses = await Promise.all([guard(new BunAdapter()), guard(new NodeAdapter())]);

    // Then
    expect(statuses).toEqual([401, 401]);
  });

  const askTwice = async (adapter: BunAdapter | NodeAdapter): Promise<string[]> => {
    const app = await NestFactory.create(EmptyModule, adapter, { logger: false });

    apps.push(app);

    const routes = app.getHttpAdapter();

    routes.all('/users/:id', add);
    routes.get('/users/:id', tellParams);
    routes.put('/users/:userId', tellParams);
    await app.listen(0, Loopback.host);

    const url = `${await app.getUrl()}/users/5`;
    const put = await (await fetch(url, { method: 'PUT' })).text();
    const get = await (await fetch(url)).text();

    return [put, get, await (await fetch(url, { method: 'PUT' })).text()];
  };

  it('decides for each method by itself which handlers share their params', async () => {
    // When
    const [bun, node] = await Promise.all([
      askTwice(new BunAdapter()),
      askTwice(new NodeAdapter()),
    ]);

    // Then
    expect(bun).toEqual(node);
    expect(bun[1]).toContain('by the first');
  });

  it.each(['/numbers/5', '/replaced/5', '/renamed/5'])(
    'passes the params of %s on to the next handler',
    async (path) => {
      // Given
      const [bun, node] = await Promise.all([start(new BunAdapter()), start(new NodeAdapter())]);

      // When
      const actual = await ask(bun, path);

      // Then
      expect(actual).toBe(await ask(node, path));
      expect(actual).toStartWith('{');
    },
  );
});
