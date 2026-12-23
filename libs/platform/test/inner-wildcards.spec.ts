import type { INestApplication, MiddlewareConsumer, NestModule } from '@nestjs/common';
import { Controller, Get, Head, Header, Module, Param, Post } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NodeAdapter } from '@nestjs/platform-node';

import { BunAdapter } from '../src/adapters/bun.adapter.ts';
import type { BunHttpRequest, BunHttpResponse } from '../src/index.ts';
import type { NextFunction } from '../src/types/route.ts';

@Controller()
class PathsController {
  @Get('*path/edit')
  public edit(@Param() params: object): object {
    return { route: 'edit', params };
  }

  @Post('*path/edit')
  public save(@Param() params: object): object {
    return { route: 'save', params };
  }

  @Get('docs/:id')
  public doc(@Param() params: object): object {
    return { route: 'doc', params };
  }

  @Get('*path/versions/:version{/diff}')
  public version(@Param() params: object): object {
    return { route: 'version', params };
  }

  @Get('from/*start/to/*end')
  public route(@Param() params: object): object {
    return { route: 'route', params };
  }

  @Get('*path/a@b')
  public at(@Param() params: object): object {
    return { route: 'at', params };
  }

  @Get('*path/late')
  @Header('X-Route', 'get')
  public late(): string {
    return 'first';
  }

  @Head('*path/late')
  @Header('X-Route', 'head')
  public lateHead(): void {
    // Nothing to send
  }

  @Get('*org/:team-admin/members/list')
  public members(@Param() params: object): object {
    return { route: 'members', params };
  }

  @Get('acme/:file.json/meta/raw')
  public meta(@Param() params: object): object {
    return { route: 'meta', params };
  }
}

const mark = (_request: BunHttpRequest, response: BunHttpResponse, next: NextFunction): void => {
  response.setHeader('X-Guard', 'ran');
  next();
};

@Module({ controllers: [PathsController] })
class PathsModule implements NestModule {
  public configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(mark)
      .forRoutes(
        '*path/edit',
        '*path/a@b',
        '*path/versions/:version',
        '*org/:team-admin',
        '*org/:file.json',
      );
  }
}

const start = async (adapter: BunAdapter | NodeAdapter): Promise<INestApplication> => {
  const app = await NestFactory.create(PathsModule, adapter, { logger: false });

  await app.listen(0, '127.0.0.1');

  return app;
};

const ask = async (app: INestApplication, method: string, path: string): Promise<object> => {
  const response = await fetch(`${await app.getUrl()}${path}`, { method });

  return {
    status: response.status,
    text: await response.text(),
    guard: response.headers.get('x-guard'),
    route: response.headers.get('x-route'),
  };
};

describe('A wildcard before the end of a path', () => {
  let bun: INestApplication;
  let node: INestApplication;

  beforeAll(async () => {
    [bun, node] = await Promise.all([start(new BunAdapter()), start(new NodeAdapter())]);
  });

  afterAll(async () => {
    await Promise.all([bun.close(), node.close()]);
  });

  it.each([
    ['GET', '/a/edit'],
    ['GET', '/a/b/edit/'],
    ['GET', '/edit'],
    ['GET', '/a/edit/b'],
    ['GET', '/docs/edit'],
    ['GET', '/docs/1/edit'],
    ['GET', '/a%2Fb/%65dit'],
    ['GET', '/%2561/edit'],
    ['GET', '/a/a@b'],
    ['GET', '/a/versions/2'],
    ['GET', '/a/b/versions/2/diff'],
    ['GET', `/a/versions/${'9'.repeat(101)}`],
    ['GET', '/from/a/b/to/c/to/d'],
    ['GET', '/from/to/x'],
    ['GET', '/acme/dev-admin/members/list'],
    ['GET', '/acme/a.json/meta/raw'],
    ['GET', '/acme/b/a.json/meta/raw'],
    ['POST', '/a/edit'],
    ['DELETE', '/a/edit'],
    ['HEAD', '/a/late'],
  ])('answers %s %s as NodeAdapter does, with the same middleware', async (method, path) => {
    // When
    const actual = await ask(bun, method, path);

    // Then
    expect(actual).toEqual(await ask(node, method, path));
  });

  it('runs middleware for another spelling of its path too, though no route takes it', async () => {
    // When
    const answer = await ask(bun, 'GET', '/a/a%40b');

    // Then
    expect(answer).toMatchObject({ status: 404, guard: 'ran' });
  });
});
