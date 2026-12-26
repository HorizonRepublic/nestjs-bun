import type { INestApplication } from '@nestjs/common';
import { Controller, Get, Module, Next, Param, Req } from '@nestjs/common';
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

const ask = async (origin: string, path: string): Promise<string> =>
  (await fetch(`${origin}${path}`)).text();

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
