// oxlint-disable-next-line no-restricted-imports -- the server of others that the adapter is mounted on
import { createServer } from 'node:http';
import { Readable } from 'node:stream';

import type {
  ArgumentsHost,
  INestApplication,
  MiddlewareConsumer,
  NestModule,
} from '@nestjs/common';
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
      .exclude('public', 'front/public')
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
  'names none': (incoming, done) => {
    Reflect.set(incoming, 'originalUrl', undefined);
    rewrite(incoming, done);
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
      originalUrl: '/front/public',
      url: '/public',
    });

    // Of NodeAdapter only the server runs the hook, not its instance
    if (adapter instanceof NodeAdapter) adapter.getHttpServer().emit('request', incoming, outgoing);
    else adapter.getInstance<NodeListener>()(incoming, outgoing);
  });

  const { status } = await request(server).get('/front/public');

  await app.close();

  return status;
};

const watchHook = async (adapter: BunAdapter | NodeAdapter): Promise<unknown[]> => {
  const urls: unknown[] = [];

  const read = (incoming: BunHttpRequest): void => {
    urls.push(Reflect.apply(adapter.getRequestUrl.bind(adapter), undefined, [incoming]));
  };

  await ask(
    adapter,
    (incoming, done) => {
      read(incoming);
      incoming.url = '/admin';
      read(incoming);
      incoming.originalUrl = '/named';
      read(incoming);
      done();
    },
    '/public',
  );

  return urls;
};

// As Express does with what it is called with
const swapPrototype = (incoming: object): void => {
  Object.setPrototypeOf(incoming, Readable.prototype);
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
      'changes the URL and takes the name away',
      (incoming, done): void => {
        Reflect.set(incoming, 'originalUrl', undefined);
        rewrite(incoming, done);
      },
    ],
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

  it('is the current one for getRequestUrl() within the hook', async () => {
    // When
    const actual = await watchHook(new BunAdapter());

    // Then
    expect(actual).toEqual(['/public', '/admin', '/named']);
    expect(actual).toEqual(await watchHook(new NodeAdapter()));
  });

  it('is there for the filters when the answer of the hook itself fails', async () => {
    // Given
    const adapter = new BunAdapter();

    const app = await NestFactory.create<NestBunApplication>(PagesModule, adapter, {
      logger: false,
    });

    app.useGlobalFilters({
      catch: (_error: unknown, host: ArgumentsHost): void => {
        const http = host.switchToHttp();

        http.getResponse<BunHttpResponse>().end(http.getRequest<BunHttpRequest>().originalUrl);
      },
    });

    adapter.setOnRequestHook((_incoming, response) => {
      response.sendFile('/nowhere/none.txt');
    });

    await app.init();

    // When
    const { body } = await app.inject('/public');

    // Then
    expect(body).toBe('/public');
    await app.close();
  });

  it.each(['hook', 'listener'])(
    'keeps no request open that a %s has handed to an application of Express',
    async (kind) => {
      // Given
      const adapter = new BunAdapter();

      const app = await NestFactory.create<NestBunApplication>(PagesModule, adapter, {
        logger: false,
      });

      if (kind === 'listener') app.getHttpServer().on('request', swapPrototype);
      else {
        adapter.setOnRequestHook((incoming, _response, done) => {
          swapPrototype(incoming);
          done();
        });
      }

      await app.init();

      // When
      const { statusCode } = await app.inject('/public');

      // Then
      expect(statusCode).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
      await app.close();
    },
  );

  it.each<[string, Hook]>([
    [
      'does nothing',
      (_incoming, done): void => {
        done();
      },
    ],
    ['names the URL if nobody has', hooks['names the URL if nobody has'] ?? rewrite],
  ])('is that of another BunAdapter in front for one that %s', async (_what, hook) => {
    // Given
    const inner = new BunAdapter();

    const outer = await NestFactory.create<NestBunApplication>(PagesModule, new BunAdapter(), {
      logger: false,
    });

    const seen: string[] = [];

    inner.setOnRequestHook((incoming, _response, done) => {
      hook(incoming, done);
    });

    inner.use((incoming: BunHttpRequest, response: BunHttpResponse) => {
      seen.push(inner.getRequestUrl(incoming), incoming.originalUrl);
      response.end();
    });

    outer.use('/front', inner.getInstance());

    const mounted = await NestFactory.create(PagesModule, inner, { logger: false });

    // When
    await Promise.all([mounted.init(), outer.init()]);
    await outer.inject('/front/public');

    // Then
    expect(seen).toEqual(['/front/public', '/front/public']);
    await Promise.all([mounted.close(), outer.close()]);
  });

  it('is set again for a server in front when a hook has taken it away', async () => {
    // Given
    const inner = new BunAdapter();
    const mounted = await NestFactory.create(PagesModule, inner, { logger: false });
    const seen: unknown[] = [];

    inner.setOnRequestHook((incoming, _response, done) => {
      Reflect.set(incoming, 'originalUrl', undefined);
      done();
    });

    await mounted.init();

    const server = createServer((incoming, outgoing) => {
      Object.assign(incoming, { originalUrl: '/front/public', url: '/public' });

      outgoing.once('finish', () => {
        seen.push(Reflect.get(incoming, 'originalUrl'));
      });

      inner.getInstance<NodeListener>()(incoming, outgoing);
    });

    // When
    await request(server).get('/front/public');

    // Then
    expect(seen).toEqual(['/public']);
    await mounted.close();
  });

  it('counts also when a listener has taken away what a server in front has set', async () => {
    // Given
    const adapter = new BunAdapter();

    const app = await NestFactory.create<NestBunApplication>(PagesModule, adapter, {
      logger: false,
    });

    app.getHttpServer().on('request', (incoming: BunHttpRequest) => {
      Reflect.set(incoming, 'originalUrl', undefined);
    });

    adapter.setOnRequestHook((incoming, _response, done) => {
      incoming.url = '/admin';
      done();
    });

    await app.init();

    const server = createServer((incoming, outgoing) => {
      Object.assign(incoming, { originalUrl: '/front/public', url: '/public' });
      adapter.getInstance<NodeListener>()(incoming, outgoing);
    });

    // When
    const { status } = await request(server).get('/front/public');

    // Then
    expect(status).toBe(HttpStatus.UNAUTHORIZED);
    await app.close();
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
