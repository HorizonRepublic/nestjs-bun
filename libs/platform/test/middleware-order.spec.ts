import type { ArgumentsHost, INestApplication } from '@nestjs/common';
import { Body, Controller, Get, Logger, Module, Param, Post } from '@nestjs/common';
import type { RequestHandler } from '@nestjs/common/internal';
import { NestFactory } from '@nestjs/core';
import type { AbstractHttpAdapter } from '@nestjs/core';
import { NodeAdapter } from '@nestjs/platform-node';

import type { BunHttpRequest, BunHttpResponse, NestBunApplication } from '../src/index.ts';
import { BunAdapter } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';
import { RawHttp } from '../src/testing/raw-http.ts';
import type { NextFunction } from '../src/types/route.ts';

@Controller()
class PagesController {
  @Get('page')
  public show(): string {
    return 'page';
  }

  @Get('items/:id')
  public find(@Param('id') id: string): object {
    return { isSeven: id === '7' };
  }

  @Post('page')
  public echo(@Body() body: object): object {
    return body;
  }
}

@Module({ controllers: [PagesController] })
class PagesModule {}

type TestedAdapter = Pick<AbstractHttpAdapter, 'get' | 'post' | 'use'>;
type Handler = RequestHandler<BunHttpRequest, BunHttpResponse>;

type Setup = (adapter: TestedAdapter, note: (name: string) => Handler) => void;

const answer: Handler = (_request, response) => {
  response.status(200).end('answered');
};

const runScenario = async (
  adapter: AbstractHttpAdapter,
  setUp: Setup,
  path: string,
  init: RequestInit = {},
): Promise<object> => {
  const seen: string[] = [];
  const app = await NestFactory.create(PagesModule, adapter, { logger: false });

  const note =
    (name: string): Handler =>
    (_request, _response, next): void => {
      seen.push(name);
      next?.();
    };

  setUp(adapter, note);

  await app.listen(0, Loopback.host);

  const response = await fetch(`${await app.getUrl()}${path}`, init);
  const text = await response.text();

  await app.close();

  return { status: response.status, text, seen };
};

const rewrite: Handler = (request, _response, next) => {
  request.url = '/new';
  next?.();
};

const changeMethod: Handler = (request, _response, next) => {
  request.method = 'POST';
  next?.();
};

describe('Middleware added after a route', () => {
  it.each<[string, string, readonly string[], Setup]>([
    [
      'does not run for that route',
      '/docs',
      ['first'],
      (adapter, note): void => {
        adapter.use('/', note('first'));
        adapter.get('/docs', answer);
        adapter.use('/', note('second'));
      },
    ],
    [
      'runs for the routes that come later',
      '/page',
      ['first', 'second'],
      (adapter, note): void => {
        adapter.use('/', note('first'));
        adapter.get('/docs', answer);
        adapter.use('/', note('second'));
      },
    ],
    [
      'runs when the route calls next() and a later one takes over',
      '/docs',
      ['route', 'guard'],
      (adapter, note): void => {
        adapter.get('/docs', note('route'));
        adapter.use('/docs', note('guard'));
        adapter.get('/docs', answer);
      },
    ],
    [
      'lets the later routes go on among themselves',
      '/docs',
      ['route', 'guard', 'later route'],
      (adapter, note): void => {
        adapter.get('/docs', note('route'));
        adapter.use('/docs', note('guard'));
        adapter.get('/docs', note('later route'));
        adapter.get('/:name', answer);
      },
    ],
    [
      'leaves the later routes their parameters',
      '/items/7',
      [],
      (adapter): void => {
        adapter.get('/docs', answer);
      },
    ],
    [
      'does not run for a path that a route made impossible to decode',
      '/docs',
      [],
      (adapter, note): void => {
        adapter.get('/docs', (request, _response, next) => {
          request.url = '/none/%/x';
          next?.();
        });

        adapter.use('/', note('late'));
      },
    ],
    [
      'runs every handler of a route, whatever the first did to the method',
      '/docs',
      ['second'],
      (adapter, note): void => {
        adapter.get('/docs', changeMethod);
        adapter.get('/docs', note('second'));
      },
    ],
    [
      'goes on with the method that a route left',
      '/page',
      ['POST'],
      (adapter, note): void => {
        adapter.get('/page', changeMethod);
        adapter.get('/:name', note('GET'));
        adapter.post('/:name', note('POST'));
      },
    ],
    [
      'runs when no route takes the path',
      '/none',
      ['first', 'second'],
      (adapter, note): void => {
        adapter.use('/', note('first'));
        adapter.get('/docs', answer);
        adapter.use('/', note('second'));
      },
    ],
    [
      'answers with a later route only for a path it rewrote',
      '/old',
      ['late'],
      (adapter, note): void => {
        adapter.get('/new', note('early'));

        adapter.use('/', rewrite);

        adapter.get('/new', note('late'));
        adapter.get('/new', answer);
      },
    ],
  ])('%s, as on Node', async (_name, path, order, setUp) => {
    // When
    const sut = await runScenario(new BunAdapter(), setUp, path);

    // Then
    expect(sut).toMatchObject({ seen: order });
    expect(sut).toEqual(await runScenario(new NodeAdapter(), setUp, path));
  });

  it('reads the body for the routes that come after the parsers', async () => {
    // Given
    const init = {
      method: 'POST',
      body: '{"a":1}',
      headers: { 'content-type': 'application/json' },
    };

    // When
    const sut = await runScenario(
      new BunAdapter(),
      (adapter, note) => {
        adapter.get('/docs', note('route'));
      },
      '/page',
      init,
    );

    // Then
    expect(sut).toMatchObject({ status: 201, text: '{"a":1}' });
  });

  it('answers 414 when no later route takes a param that is too long', async () => {
    // Given
    const path = `/users/${'a'.repeat(101)}`;

    // When
    const sut = await runScenario(
      new BunAdapter(),
      (adapter, note) => {
        adapter.get('/users/:id', answer);
        adapter.use('/', note('late'));
      },
      path,
    );

    // Then
    expect(sut).toMatchObject({ status: 414, seen: ['late'] });
  });

  describe('that takes its time', () => {
    let app: INestApplication;
    let adapter: BunAdapter;

    beforeEach(async () => {
      adapter = new BunAdapter();
      app = await NestFactory.create(PagesModule, adapter, { logger: false });
    });

    afterEach(async () => {
      await app.close();
    });

    it('is not passed by a second next() of the route before it', async () => {
      // Given
      const onLateRoute = jest.fn(answer);

      adapter.get(
        '/docs',
        (_request: BunHttpRequest, _response: BunHttpResponse, next: NextFunction) => {
          next();
          next();
        },
      );

      adapter.use(async (_request: BunHttpRequest, response: BunHttpResponse) => {
        await Bun.sleep(5);
        response.status(401).end();
      });

      adapter.get('/docs', onLateRoute);
      adapter.get('/:name', onLateRoute);
      await app.listen(0, Loopback.host);

      // When
      const response = await fetch(`${await app.getUrl()}/docs`);

      // Then
      expect(response.status).toBe(401);
      expect(onLateRoute).not.toHaveBeenCalled();
    });

    it('does not hide an error of the route before it', async () => {
      // Given
      adapter.get(
        '/docs',
        (_request: BunHttpRequest, _response: BunHttpResponse, next: NextFunction) => {
          next();
          next(new TypeError('broken'));
        },
      );

      adapter.use(
        async (_request: BunHttpRequest, _response: BunHttpResponse, next: NextFunction) => {
          await Bun.sleep(5);
          next();
        },
      );

      await app.listen(0, Loopback.host);

      // When / Then
      expect((await fetch(`${await app.getUrl()}/docs`)).status).toBe(500);
    });

    it('tells the filters once of a route that fails after its next()', async () => {
      // Given
      const seen: unknown[] = [];
      const failure = new TypeError('broken');

      adapter.post(
        '/docs',
        (_request: BunHttpRequest, _response: BunHttpResponse, next: NextFunction) => {
          next();

          throw failure;
        },
      );

      app.useGlobalFilters({
        catch: (error: unknown, host: ArgumentsHost): void => {
          seen.push(error);
          host.switchToHttp().getResponse<BunHttpResponse>().status(500).end();
        },
      });

      await app.listen(0, Loopback.host);

      // When
      const { status } = await fetch(`${await app.getUrl()}/docs`, {
        method: 'POST',
        body: '{}',
        headers: { 'content-type': 'application/json' },
      });

      await Bun.sleep(10);

      // Then
      expect(status).toBe(500);
      expect(seen).toEqual([failure]);
    });

    it('answers the first of two errors, and logs the second', async () => {
      // Given
      const seen: unknown[] = [];
      const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const second = new TypeError('second');

      adapter.get(
        '/docs',
        (_request: BunHttpRequest, _response: BunHttpResponse, next: NextFunction) => {
          next(new TypeError('first'));

          throw second;
        },
      );

      app.useGlobalFilters({
        catch: (error: Error, host: ArgumentsHost): void => {
          seen.push(error.message);
          host.switchToHttp().getResponse<BunHttpResponse>().status(500).end();
        },
      });

      await app.listen(0, Loopback.host);

      // When
      const { status } = await fetch(`${await app.getUrl()}/docs`);

      // Then
      expect(status).toBe(500);
      expect(seen).toEqual(['first']);
      expect(logged).toHaveBeenCalledWith(second.stack);

      logged.mockRestore();
    });

    it('is not reached by a path that Bun changed', async () => {
      // Given
      adapter.get('/docs', answer);
      adapter.use(answer);
      await app.listen(0, Loopback.host);

      // When
      const sut = await RawHttp.send(
        Loopback.readPort(app.getHttpServer()),
        'GET /private/../page HTTP/1.1\r\nHost: h.test',
      );

      // Then
      expect(sut).toStartWith('HTTP/1.1 404');
    });
  });
});

describe('A check added as a route before the start', () => {
  it.each<[string, (app: NestBunApplication) => unknown]>([
    ['nothing else', (): unknown => undefined],
    ['a parser for JSON', (app): unknown => app.useBodyParser('json')],
    [
      'parsers for all bodies',
      (app): unknown => app.useBodyParser('json').useBodyParser('urlencoded'),
    ],
  ])('is asked before a more specific route of a controller, after %s', async (_what, setUp) => {
    // Given
    const app = await NestFactory.create<NestBunApplication>(PagesModule, new BunAdapter(), {
      logger: false,
    });

    setUp(app);

    app
      .getHttpAdapter()
      .all('/items/*rest', (_request: BunHttpRequest, response: BunHttpResponse) => {
        response.status(401).send('no key');
      });

    await app.listen(0, Loopback.host);

    // When
    const { status } = await fetch(`${await app.getUrl()}/items/7`);

    // Then
    expect(status).toBe(401);
    await app.close();
  });
});
