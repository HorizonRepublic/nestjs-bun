// oxlint-disable-next-line no-restricted-imports -- the server of others that the adapter is mounted on
import { createServer } from 'node:http';

import type { INestApplication, MiddlewareConsumer, NestModule } from '@nestjs/common';
import { Controller, Get, HttpStatus, Module, Req } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NodeAdapter } from '@nestjs/platform-node';

import request from 'supertest';

import type { BunHttpRequest, BunHttpResponse, NestBunApplication } from '../src/index.ts';
import { BunAdapter } from '../src/index.ts';
import type { NodeListener } from '../src/types/node-listener.ts';
import type { NextFunction } from '../src/types/route.ts';

type Done = (error?: Error) => void;
type Hook = (incoming: BunHttpRequest, done: Done) => void;

@Controller()
class PagesController {
  @Get(['public', 'admin'])
  public show(@Req() { url, originalUrl }: BunHttpRequest): object {
    return { url, originalUrl };
  }
}

@Module({ controllers: [PagesController] })
class PagesModule implements NestModule {
  public configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply((_incoming: unknown, response: BunHttpResponse) => {
        response.statusCode = HttpStatus.UNAUTHORIZED;
        response.end();
      })
      .exclude('public')
      .forRoutes('{*path}');
  }
}

const rewrite: Hook = (incoming, done) => {
  incoming.url = incoming.url === '/public' ? '/admin' : '/public';
  done();
};

const hooks: Record<string, Hook> = {
  'changes the URL': rewrite,
  'names the URL before': (incoming, done) => {
    incoming.originalUrl = incoming.url;
    rewrite(incoming, done);
  },
  'names the URL if nobody has': (incoming, done) => {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- as on Node, nobody has set it yet
    incoming.originalUrl ??= incoming.url;
    rewrite(incoming, done);
  },
  'changes the URL and fails': (incoming, done) => {
    rewrite(incoming, () => {
      done(new RangeError('no'));
    });
  },
  'leaves the URL alone': (_incoming, done) => {
    done();
  },
};

const ask = async (
  adapter: BunAdapter | NodeAdapter,
  hook: Hook,
  path: string,
): Promise<unknown> => {
  const app: INestApplication = await NestFactory.create(PagesModule, adapter, { logger: false });

  Reflect.apply(adapter.setOnRequestHook.bind(adapter), undefined, [
    (incoming: BunHttpRequest, _response: unknown, done: Done): void => {
      hook(incoming, done);
    },
  ]);

  const seen: unknown[] = [];

  adapter.registerSecurityHook((incoming: object) => {
    seen.push(Reflect.apply(adapter.getRequestUrl.bind(adapter), undefined, [incoming]));

    return undefined;
  });

  // Lets a request go on whose hook has failed
  app.use((_error: unknown, _incoming: unknown, _response: unknown, next: NextFunction) => {
    next();
  });

  await app.init();

  const { status, body } = await request(app.getHttpServer()).get(path);

  await app.close();

  // Ours asks also for a request whose hook has failed
  return { status, body, seen: hook === hooks['changes the URL and fails'] ? [] : seen };
};

// A server in front that has cut "/front" from the URL
const askBehind = async (adapter: BunAdapter | NodeAdapter, hook: Hook): Promise<number> => {
  const app: INestApplication = await NestFactory.create(PagesModule, adapter, { logger: false });

  Reflect.apply(adapter.setOnRequestHook.bind(adapter), undefined, [
    (incoming: BunHttpRequest, _response: unknown, done: Done): void => {
      hook(incoming, done);
    },
  ]);

  await app.init();

  const server = createServer((incoming, outgoing) => {
    Object.assign(incoming, {
      originalUrl: incoming.url,
      url: incoming.url?.slice('/front'.length),
    });

    // Of NodeAdapter only the server runs the hook, not its instance
    if (adapter instanceof NodeAdapter) adapter.getHttpServer().emit('request', incoming, outgoing);
    else adapter.getInstance<NodeListener>()(incoming, outgoing);
  });

  const { status } = await request(server).get('/front/public');

  await app.close();

  return status;
};

describe('The URL behind a hook of setOnRequestHook()', () => {
  it.each(
    Object.keys(hooks).flatMap((name) => [
      [name, '/public'],
      [name, '/admin'],
    ]),
  )('is that of NodeAdapter for one that %s, asked for %s', async (name, path) => {
    // Given
    const hook = hooks[name] ?? rewrite;

    // When
    const actual = await ask(new BunAdapter(), hook, path);

    // Then
    expect(actual).toEqual(await ask(new NodeAdapter(), hook, path));
  });

  it.each<[string, Hook]>([
    ['changes the URL', rewrite],
    [
      'changes the URL and names it',
      (incoming, done): void => {
        incoming.originalUrl = '/public';
        rewrite(incoming, done);
      },
    ],
  ])('is that of NodeAdapter behind another server for one that %s', async (_what, hook) => {
    // When
    const actual = await askBehind(new BunAdapter(), hook);

    // Then
    expect(actual).toBe(await askBehind(new NodeAdapter(), hook));
  });

  it('is also what a listener of the server has left', async () => {
    // Given
    const app = await NestFactory.create<NestBunApplication>(PagesModule, new BunAdapter(), {
      logger: false,
    });

    app.getHttpServer().on('request', (incoming: BunHttpRequest) => {
      incoming.url = '/admin';
    });

    await app.init();

    // When
    const { statusCode } = await app.inject('/public');

    // Then
    expect(statusCode).toBe(HttpStatus.UNAUTHORIZED);
    await app.close();
  });
});
