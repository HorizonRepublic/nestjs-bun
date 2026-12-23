import { mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Controller, Get, Header, HttpStatus, Module, Query, Render } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

// @ts-expect-error -- the package ships no types
import ejs from 'ejs';

import type {
  BunHttpRequest,
  BunHttpResponse,
  NestBunApplication,
  ViewOptions,
} from '../src/index.ts';
import { BunAdapter } from '../src/index.ts';
import type { NextFunction } from '../src/types/route.ts';

@Controller()
class PagesController {
  @Get('page')
  @Render('page')
  public show(@Query() query: Record<string, unknown>): object {
    return { name: 'Tom', ...query };
  }

  @Get('text')
  @Render('page')
  @Header('Content-Type', 'text/plain')
  public showText(): object {
    return { name: 'Tom' };
  }

  @Get('outside')
  @Render('../secret')
  public leave(): object {
    return {};
  }

  @Get('missing')
  @Render('missing')
  public miss(): object {
    return {};
  }

  @Get('bare')
  @Render('page')
  public showNothing(): void {
    // The view gets the locals alone
  }
}

@Module({ controllers: [PagesController] })
class PagesModule {}

const folder = join(tmpdir(), `views-${Bun.randomUUIDv7()}`);
const views = join(folder, 'views');

const showUser = (_file: string, { user, name }: Record<string, unknown>): string =>
  `${String(user)} ${String(name)}`;

describe('@Render() on BunAdapter', () => {
  let app: NestBunApplication;

  beforeAll(async () => {
    await mkdir(join(views, 'parts'), { recursive: true });

    await Promise.all([
      Bun.write(join(folder, 'secret.ejs'), 'secret'),
      Bun.write(join(views, 'page.ejs'), '<p><%= name %></p><%- include("parts/end") %>'),
      Bun.write(join(views, 'parts', 'end.ejs'), '<hr>'),
      Bun.write(join(views, 'page.tpl'), 'template'),
    ]);
  });

  afterAll(async () => {
    await rm(folder, { recursive: true });
  });

  beforeEach(async () => {
    app = await NestFactory.create<NestBunApplication>(PagesModule, new BunAdapter(), {
      logger: false,
      abortOnError: false,
    });
  });

  afterEach(async () => {
    await app.close();
  });

  const useEngine = async (options: string | ViewOptions): Promise<void> => {
    app.setBaseViewsDir(views).setViewEngine(options);
    await app.init();
  };

  it('renders a view of ejs with its includes, as escaped HTML', async () => {
    // Given
    await useEngine({ engine: { ejs } });

    // When
    const response = await app.inject('/page?name=<b>');

    // Then
    expect(response.body).toBe('<p>&lt;b&gt;</p><hr>');
    expect(response.headers['content-type']).toBe('text/html; charset=utf-8');
  });

  it('keeps the content type of the handler', async () => {
    // Given
    await useEngine({ engine: { ejs } });

    // When
    const response = await app.inject('/text');

    // Then
    expect(response.headers['content-type']).toBe('text/plain; charset=utf-8');
  });

  it.each(['delimiter=?', 'client=1', 'cache=1', 'settings[view options][client]=1', 'settings=x'])(
    'takes no option of the engine from the request: %s',
    async (query) => {
      // Given
      await useEngine({ engine: { ejs } });

      // When
      const response = await app.inject(`/page?${query}`);

      // Then
      expect(response.body).toBe('<p>Tom</p><hr>');
    },
  );

  it.each([
    ['outside of the folder', '/outside'],
    ['that does not exist', '/missing'],
  ])('answers 500 for a view %s, without its path', async (_kind, url) => {
    // Given
    await useEngine({ engine: { ejs } });

    // When
    const response = await app.inject(url);

    // Then
    expect(response.statusCode).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(response.json()).toEqual({ statusCode: 500, message: 'Internal server error' });
  });

  it('answers 500 without an engine', async () => {
    // Given
    await app.init();

    // When
    const response = await app.inject('/page');

    // Then
    expect(response.statusCode).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
  });

  it('answers 500 for an engine that is not installed', async () => {
    // Given
    await useEngine('no-such-engine');

    // When
    const response = await app.inject('/page');

    // Then
    expect(response.statusCode).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
  });

  it('refuses options without an engine', () => {
    expect(() => app.setViewEngine({ engine: {} })).toThrow('needs an engine');
  });

  it.each<[string, unknown, string]>([
    [
      'compile()',
      {
        compile:
          (source: string) =>
          (data: { name: string }): string =>
            `${source} ${data.name}`,
      },
      'template Tom',
    ],
    [
      'renderFile() that gives a promise',
      { renderFile: (): Promise<string> => Promise.resolve('later') },
      'later',
    ],
    [
      'a function that calls back',
      (_file: string, data: { name: string }, done: (error: null, html: string) => void): void => {
        done(null, data.name);
      },
      'Tom',
    ],
  ])('renders with %s', async (_kind, engine, expected) => {
    // Given
    await useEngine({ engine: { tpl: engine } });

    // When
    const response = await app.inject('/page');

    // Then
    expect(response.body).toBe(expected);
  });

  it.each<[string, unknown]>([
    ['has no way to render', {}],
    [
      'calls back with an error',
      (_file: string, _data: object, done: (error: Error) => void): void => {
        done(new TypeError('broken view'));
      },
    ],
  ])('answers 500 when the engine %s', async (_kind, engine) => {
    // Given
    await useEngine({ engine: { tpl: engine } });

    // When
    const response = await app.inject('/page');

    // Then
    expect(response.statusCode).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
  });

  it.each([
    [true, 1],
    [false, 2],
  ])(
    'with production: %p compiles a view %i time(s) for two requests',
    async (production, times) => {
      // Given
      const compile = jest.fn((): (() => string) => () => 'x');

      await useEngine({ engine: { tpl: { compile } }, production });

      // When
      await app.inject('/page');
      await app.inject('/page');

      // Then
      expect(compile).toHaveBeenCalledTimes(times);
    },
  );

  it('gives each request its own locals', async () => {
    // Given
    app.setLocal('user', 'nobody');

    app.use(({ query }: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
      if (query['user'] !== undefined) response.locals['user'] = query['user'];

      next();
    });

    await useEngine({
      engine: { tpl: showUser },
      defaultContext: { user: 'default', name: 'none' },
    });

    // When
    const responses = await Promise.all(
      ['/bare?user=1', '/bare', '/bare?user=2'].map((url) => app.inject(url)),
    );

    // Then
    expect(responses.map(({ body }) => body)).toEqual(['1 none', 'nobody none', '2 none']);
  });

  it('sends through a send() that middleware replaced', async () => {
    // Given
    app.use((_request: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
      const send = response.send.bind(response);

      response.send = (body): BunHttpResponse => send(`${String(body)}!`);
      next();
    });

    await useEngine({ engine: { tpl: (): string => 'x' } });

    // When
    const response = await app.inject('/page');

    // Then
    expect(response.body).toBe('x!');
  });
});
