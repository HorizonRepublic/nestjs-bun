import type { ArgumentsHost } from '@nestjs/common';
import {
  All,
  Body,
  Controller,
  Delete,
  Get,
  HttpStatus,
  Module,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import request from 'supertest';

import { BunAdapter } from '../src/adapters/bun.adapter.ts';
import type { BunHttpRequest, BunHttpResponse, NestBunApplication } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';
import { RawHttp } from '../src/testing/raw-http.ts';
import type { NextFunction } from '../src/types/route.ts';

type Middleware = (incoming: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => void;

@Controller()
class PagesController {
  @Get('old/:id')
  public findOld(@Param('id') id: string): unknown {
    return { route: 'old', id };
  }

  @Get('new/:id')
  public findNew(@Param('id') id: string, @Req() incoming: BunHttpRequest): unknown {
    const { url, originalUrl, query } = incoming;

    return { route: 'new', id, url, originalUrl, query };
  }

  @Post('new/:id')
  public create(): unknown {
    return { route: 'create' };
  }

  @Delete('new/:id')
  public remove(@Body() body: unknown): unknown {
    return { route: 'remove', body };
  }

  @All('admin')
  public admin(): unknown {
    return { route: 'admin' };
  }
}

@Module({ controllers: [PagesController] })
class PagesModule {}

const change =
  (update: (incoming: BunHttpRequest) => void): Middleware =>
  (incoming, _response, next) => {
    update(incoming);
    next();
  };

const rewrite = (from: string, to: string): Middleware =>
  change((incoming) => {
    incoming.url = incoming.url.replace(from, () => to);
  });

const refuse: Middleware = (_incoming, response) => {
  response.statusCode = HttpStatus.UNAUTHORIZED;
  response.end();
};

describe('Middleware that changes the request on BunAdapter', () => {
  let app: NestBunApplication;
  let adapter: BunAdapter;

  const visit = async (path: string): Promise<{ status: number; body: unknown }> => {
    await app.init();

    const { status, body } = await request(app.getHttpServer()).get(path);

    return { status, body };
  };

  beforeEach(async () => {
    adapter = new BunAdapter();

    app = await NestFactory.create<NestBunApplication>(PagesModule, adapter, {
      logger: false,
    });
  });

  afterEach(async () => {
    await app.close();
  });

  it('answers with the route of the new URL', async () => {
    // Given
    app.use(rewrite('/old/1', '/new/2'));

    // When / Then
    expect((await visit('/old/1?a=1')).body).toEqual({
      route: 'new',
      id: '2',
      url: '/new/2?a=1',
      originalUrl: '/old/1?a=1',
      query: { a: '1' },
    });
  });

  it('never takes a request past the middleware of the new path', async () => {
    // Given: the route of "/old/1" keeps no middleware of "/new" in its list
    app.use(rewrite('/old', '/new'));
    app.use('/new', refuse);

    // When / Then
    expect((await visit('/old/1')).status).toBe(HttpStatus.UNAUTHORIZED);
  });

  it('runs what comes after the change for the new path, and nothing twice', async () => {
    // Given
    const calls: string[] = [];

    const save = (name: string): Middleware =>
      change(() => {
        calls.push(name);
      });

    app.use('/old', save('old, before'));
    app.use('/new', save('new, before'));
    app.use(save('all, before'));
    app.use(rewrite('/old', '/new'));
    app.use('/old', save('old, after'));
    app.use('/new', save('new, after'));

    // When
    await visit('/old/1');

    // Then
    expect(calls).toEqual(['old, before', 'all, before', 'new, after']);
  });

  it.each([
    ['/old', '/9', '/old/9'],
    ['/old/1', '/?b=2', '/old/1?b=2'],
  ])('reads a URL set below %s as relative to it', async (mount, url, expected) => {
    // Given
    const seen: string[] = [];

    app.use(
      mount,
      change((incoming) => {
        incoming.url = url;
        seen.push(incoming.url);
      }),
    );

    app.use(
      change((incoming) => {
        seen.push(incoming.url);
      }),
    );

    // When
    await visit('/old/1');

    // Then
    expect(seen).toEqual([url, expected]);
  });

  it('keeps a query that was read before, with what a sanitizer took out of it', async () => {
    // Given
    app.use(
      change((incoming) => {
        delete incoming.query['bad'];
      }),
    );

    app.use(rewrite('/old/1?', '/new/1?c=3&'));

    // When / Then
    expect((await visit('/old/1?a=1&bad=2')).body).toHaveProperty('query', { a: '1' });
  });

  it.each([
    ['/%FF', HttpStatus.BAD_REQUEST],
    ['/new/1#top', HttpStatus.BAD_REQUEST],
    ['/missing', HttpStatus.NOT_FOUND],
    ['new/1', HttpStatus.NOT_FOUND],
  ])('answers a request changed to %s with %d', async (url, status) => {
    // Given
    app.use(
      change((incoming) => {
        incoming.url = url;
      }),
    );

    // When / Then
    expect((await visit('/old/1')).status).toBe(status);
  });

  it('goes on to the next route of the new path', async () => {
    // Given
    app.use(rewrite('/missing', '/first'));

    adapter.get('/first/:id', (_incoming: unknown, _response: unknown, next: NextFunction) => {
      next();
    });

    adapter.get('/first/*rest', (_incoming: unknown, response: BunHttpResponse) => {
      response.statusCode = HttpStatus.ACCEPTED;
      response.end();
    });

    // When / Then
    expect((await visit('/missing/1')).status).toBe(HttpStatus.ACCEPTED);
  });

  it('answers with the route of the new method, which gets the body', async () => {
    // Given
    app.use(
      change((incoming) => {
        incoming.method = 'DELETE';
      }),
    );

    await app.init();

    // When
    const response = await request(app.getHttpServer()).post('/new/1').send({ name: 'John' });

    // Then
    expect(response.body).toEqual({ route: 'remove', body: { name: 'John' } });
  });

  it('reads the body the client sent, even when the new method has none', async () => {
    // Given
    const bodies: unknown[] = [];

    app.use(
      change((incoming) => {
        incoming.method = 'GET';
      }),
    );

    app.useBodyParser('json');

    app.use(
      change((incoming) => {
        bodies.push(incoming.body);
      }),
    );

    await app.init();

    // When
    await request(app.getHttpServer()).post('/new/1').send({ name: 'John' });

    // Then
    expect(bodies).toEqual([{ name: 'John' }]);
  });

  it.each<[string, (incoming: BunHttpRequest) => void]>([
    [
      'method',
      (incoming): void => {
        incoming.method = 'POST';
      },
    ],
    [
      'path',
      (incoming): void => {
        incoming.url += '/';
      },
    ],
  ])(
    'gives no route to a target Bun has normalized, whatever its new %s',
    async (_what, update) => {
      // Given
      app.use(change(update));
      await app.listen(0, Loopback.host);

      const { port } = new URL(await app.getUrl());

      // When
      const status = RawHttp.readStatus(
        await RawHttp.send(Number(port), 'GET /old/../admin HTTP/1.1\r\nHost: a\r\n\r\n'),
      );

      // Then
      expect(status).toBe(HttpStatus.NOT_FOUND);
    },
  );

  it('does not go back to the original route when the new URL is missing', async () => {
    // Given
    app.use(
      change((incoming) => {
        Reflect.set(incoming, 'url', undefined);
      }),
    );

    // When / Then
    expect((await visit('/old/1')).status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
  });

  it('keeps nothing of one unmatched request for the next', async () => {
    // Given
    const seen: unknown[] = [];

    app.use(rewrite('/old', '/missing'));

    app.useGlobalFilters({
      catch: (_error: unknown, host: ArgumentsHost): void => {
        const incoming = host.switchToHttp().getRequest<BunHttpRequest>();

        seen.push({ ...incoming.params });
        incoming.params['leak'] = 'yes';
        host.switchToHttp().getResponse<BunHttpResponse>().end();
      },
    });

    // When
    await visit('/old/1');
    await visit('/old/1');

    // Then
    expect(seen).toEqual([{}, {}]);
  });

  it('keeps the changes of concurrent requests apart', async () => {
    // Given
    app.use(async (incoming: BunHttpRequest, _response: unknown, next: NextFunction) => {
      const id = incoming.url.split('/').at(-1) ?? '';

      await Bun.sleep(Number(id) % 3);
      incoming.url = `/new/${id}`;
      next();
    });

    await app.listen(0, Loopback.host);

    const origin = await app.getUrl();
    const ids = Array.from({ length: 60 }, (_, index) => String(index));

    // When
    const found = await Promise.all(
      ids.map(async (id) => (await fetch(`${origin}/old/${id}`)).json()),
    );

    // Then
    expect(found).toEqual(
      ids.map((id) => ({
        route: 'new',
        id,
        url: `/new/${id}`,
        originalUrl: `/old/${id}`,
        query: {},
      })),
    );
  });
});
