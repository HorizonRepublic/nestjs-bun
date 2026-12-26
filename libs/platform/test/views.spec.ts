import { mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import { Catch, Controller, Get, Header, HttpStatus, Module, Query, Render } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

// @ts-expect-error -- the package ships no types
import ejs from 'ejs';

import type {
  BunHttpRequest,
  BunHttpResponse,
  NestBunApplication,
  BunViewOptions,
} from '../src/index.ts';
import { BunAdapter } from '../src/index.ts';
import { TestingRequest } from '../src/testing/testing-request.ts';
import type { NextFunction } from '../src/types/route.ts';
import { ViewEngine } from '../src/views/view-engine.ts';
import { ViewRenderer } from '../src/views/view-renderer.ts';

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

@Catch(TypeError)
class ConflictFilter implements ExceptionFilter<TypeError> {
  public catch(_error: TypeError, host: ArgumentsHost): void {
    host.switchToHttp().getResponse<BunHttpResponse>().status(HttpStatus.CONFLICT).send('taken');
  }
}

const failAsNotFound = (): never => {
  throw Object.assign(new TypeError('no such cat'), {
    status: 404,
    statusCode: 404,
    expose: true,
  });
};

const showMark = function showMark(
  this: { mark: string },
  _data: object,
  { filepath }: { filepath: string },
): string {
  return `${this.mark}${filepath}`;
};

type ViewCallback = (error: null, html: unknown) => void;

const failToRead = (): never => {
  throw new TypeError('broken');
};

const callLate =
  (build: () => unknown) =>
  (_file: string, _data: unknown, callback: ViewCallback): void => {
    setImmediate(() => {
      callback(null, build());
    });
  };

const callTwice = (_file: string, _data: unknown, callback: ViewCallback): void => {
  callback(null, 'first');
  callback(null, Promise.reject(new TypeError('broken')));
};

interface Helpers {
  up(text: string): string;
}

const greet = (_data: object, { helpers }: { helpers: Helpers }): string => helpers.up('tom');

const renderView = async (app: NestBunApplication, view: string): Promise<void> => {
  await app.getHttpAdapter().render(TestingRequest.create().res, view, {});
};

describe('@Render() on BunAdapter', () => {
  let app: NestBunApplication;

  beforeAll(async () => {
    await mkdir(join(views, 'parts'), { recursive: true });

    await Promise.all([
      Bun.write(join(folder, 'secret.ejs'), 'secret'),
      Bun.write(join(views, 'page.ejs'), '<p><%= name %></p><%- include("parts/end") %>'),
      Bun.write(join(views, 'parts', 'end.ejs'), '<hr>'),
      Bun.write(join(views, 'page.njk'), 'template'),
      Bun.write(join(views, 'async', 'end.ejs'), '<%= await "" %><hr>'),
      Bun.write(
        join(views, 'async', 'page.ejs'),
        '<p><%= await Promise.resolve(name) %></p><%- await include("end") %>',
      ),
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

  const useEngine = async (options: string | BunViewOptions): Promise<void> => {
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

  it.each(['delimiter=?', 'client=1', 'cache=1', 'settings=x'])(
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

  it.each<[string, unknown, string]>([
    ['bytes', (): Buffer => Buffer.from('<p>'), '<p>'],
    ['a promise of bytes', (): Promise<Uint8Array> => Promise.resolve(Buffer.from('<p>')), '<p>'],
    [
      'a promise of an object',
      (): Promise<URL> => Promise.resolve(new URL('http://h/')),
      'http://h/',
    ],
    [
      'bytes to the callback',
      (_file: string, _data: object, callback: (error: null, html: Buffer) => void): void => {
        const bytes = Buffer.from('<p>');

        callback(null, bytes);

        // It is the engine's again
        bytes.fill(0);
      },
      '<p>',
    ],
    ['an ArrayBuffer', (): ArrayBuffer => new TextEncoder().encode('<p>').buffer, '<p>'],
    [
      'a timer before it calls back, with a default parameter',
      (
        _file: string,
        _data: object = {},
        callback?: (error: null, html: string) => void,
      ): Promise<unknown> => Promise.resolve(setTimeout(() => callback?.(null, 'later'), 1)),
      'later',
    ],
    [
      'null before it calls back',
      (
        ...[, , callback]: [string, object, (error: null, html: string) => void]
      ): Promise<unknown> => {
        setTimeout(() => {
          callback(null, 'later');
        }, 1);

        return Promise.resolve(null);
      },
      'later',
    ],
    [
      'something else before it calls back',
      (_file: string, _data: object, callback: (error: null, html: string) => void): object => {
        setTimeout(() => {
          callback(null, 'later');
        }, 1);

        return {};
      },
      'later',
    ],
  ])('sends what an engine gives as %s', async (_what, engine, expected) => {
    // Given
    await useEngine({ engine: { tpl: engine } });

    // When / Then
    expect((await app.inject('/page')).body).toBe(expected);
  });

  it('opens a package that gives a class, as eta does, on the folder of the views', async () => {
    // Given
    class Eta {
      public constructor(private readonly config: { views: string; tags: string }) {}

      public compile(text: string): () => string {
        return () => [text, this.config.views === views, this.config.tags].join(' ');
      }
    }

    await useEngine({ engine: { tpl: { Eta } }, options: { tags: 'own' } });

    // When / Then
    expect((await app.inject('/page')).body).toBe('template true own');
  });

  it('gives the options to the template too, where Handlebars reads its helpers', async () => {
    // Given
    await useEngine({
      engine: { tpl: { compile: () => greet } },
      options: { data: true, helpers: { up: (text: string): string => text.toUpperCase() } },
    });

    // When / Then
    expect((await app.inject('/page')).body).toBe('TOM');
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
      'throws',
      (): void => {
        throw new TypeError('broken engine');
      },
    ],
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

  it('keeps its settings from the request for an engine called as by Express', async () => {
    // Given
    const show = jest.fn((_file: string, _options: Record<string, unknown>): string => 'x');

    await useEngine({
      engine: { tpl: show },
      options: { strict: true, name: 'option' },
      production: false,
    });

    // When
    await app.inject('/page?settings=x&cache=1');

    // Then
    expect(show.mock.calls[0]?.[1]).toMatchObject({
      strict: true,
      name: 'Tom',
      cache: false,
      settings: { views, 'view engine': 'tpl', 'view options': { strict: true, name: 'option' } },
    });
  });

  it('sends neither the path nor the source of a view that fails with an HTTP error', async () => {
    // Given
    await Bun.write(join(views, 'page.html'), 'secret line <% name() %>');

    app.use((_request: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
      response.locals['name'] = failAsNotFound;
      next();
    });

    await useEngine({ engine: { ejs }, viewExt: 'html' });

    // When
    const response = await app.inject('/bare');

    // Then
    expect(response.json()).toEqual({ statusCode: 500, message: 'Internal server error' });
  });

  it('keeps no compiled view for other names of its file', async () => {
    // Given
    const compile = jest.fn((): (() => string) => () => 'x');

    await useEngine({ engine: { tpl: { compile } }, production: true });

    // When
    await renderView(app, 'a/../page');
    await renderView(app, 'a/../page');

    // Then
    expect(compile).toHaveBeenCalledTimes(2);
  });

  it('looks in the new folder after setBaseViewsDir()', async () => {
    // Given
    const other = join(folder, 'other');

    await Bun.write(join(other, 'page', 'index.hbs'), 'moved');

    const compile = jest.fn(
      (source: string): (() => string) =>
        () =>
          source,
    );

    await Bun.write(join(views, 'page.hbs'), 'first');
    app.setViewEngine({ engine: { handlebars: { compile } }, templates: views, production: true });
    await app.init();

    // When
    const before = await app.inject('/page');

    app.setBaseViewsDir(other);

    const after = await app.inject('/page');

    // Then
    expect([before.body, after.body]).toEqual(['first', 'moved']);
  });

  it('runs a template with its engine and the path of the view, as Eta needs', async () => {
    // Given
    const engine = {
      mark: '!',
      compile: (): typeof showMark => showMark,
    };

    await useEngine({ engine: { tpl: engine } });

    // When
    const response = await app.inject('/page');

    // Then
    expect(response.body).toBe(`!${join(views, 'page.tpl')}`);
  });

  it('loads an installed engine by its name', async () => {
    // Given
    await useEngine('ejs');

    // When
    const load = ViewEngine.load('ejs');

    // Then
    expect(await load).toHaveProperty('renderFile');
  });

  it('leaves an error of the application to its own filter', async () => {
    // Given
    app.useGlobalFilters(new ConflictFilter());

    await useEngine({
      engine: {
        tpl: (): never => {
          throw Object.assign(new TypeError('taken'), { statusCode: HttpStatus.CONFLICT });
        },
      },
    });

    // When
    const response = await app.inject('/page');

    // Then
    expect(response.statusCode).toBe(HttpStatus.CONFLICT);
  });

  it.each([undefined, null])(
    'answers 500, not an empty page, for a template that gives %p',
    async (html) => {
      // Given
      await useEngine({ engine: { tpl: { compile: (): (() => unknown) => () => html } } });

      // When
      const response = await app.inject('/page');

      // Then
      expect(response.statusCode).toBe(500);
    },
  );

  it('takes an object that stands for a text from a compiled template', async () => {
    // Given
    const safe = { toString: (): string => 'safe' };

    await useEngine({ engine: { tpl: { compile: (): (() => object) => () => safe } } });

    // When
    const response = await app.inject('/page');

    // Then
    expect(response.body).toBe('safe');
  });

  it.each<[string, () => unknown]>([
    ['a text that cannot be read', (): object => ({ toString: failToRead })],
    ['a promise that fails', (): Promise<never> => Promise.reject(new TypeError('broken'))],
  ])('answers 500 when an engine calls back late with %s', async (_kind, build) => {
    // Given
    await useEngine({ engine: { tpl: callLate(build) } });

    // When
    const response = await app.inject('/page');

    // Then
    expect(response.statusCode).toBe(500);
  });

  it('renders a view of ejs with its option "async"', async () => {
    // Given
    app.setViewEngine({ engine: { ejs }, options: { async: true }, root: join(views, 'async') });
    await app.init();

    // When
    const response = await app.inject('/page');

    // Then
    expect(response.body).toBe('<p>Tom</p><hr>');
  });

  it('answers 500 when a view of ejs with its option "async" fails', async () => {
    // Given
    app.setViewEngine({ engine: { ejs }, options: { async: true }, root: join(views, 'async') });
    await app.init();

    // When
    const response = await app.inject('/bare');

    // Then
    expect(response.statusCode).toBe(500);
  });

  it('looks for views of nunjucks by the ending "njk"', async () => {
    // Given
    await useEngine({ engine: { nunjucks: (file: string): string => basename(file) } });

    // When
    const response = await app.inject('/page');

    // Then
    expect(response.body).toBe('page.njk');
  });

  it('waits for a promise given to the callback', async () => {
    // Given
    await useEngine({ engine: { tpl: callLate(() => Promise.resolve('late')) } });

    // When
    const response = await app.inject('/page');

    // Then
    expect(response.body).toBe('late');
  });

  it('keeps the first text of an engine that calls back again and fails', async () => {
    // Given
    await useEngine({ engine: { tpl: callTwice } });

    // When
    const response = await app.inject('/page');

    // Then
    expect(response.body).toBe('first');
  });

  it('keeps the default folder for an empty root', async () => {
    // Given
    const sut = new ViewRenderer();

    // When
    sut.setEngine({ engine: { ejs }, root: '' });

    // Then
    expect(Reflect.get(sut, 'roots')).toEqual([join(process.cwd(), 'views')]);
  });

  it('takes a function under the name of nunjucks', async () => {
    // Given
    await useEngine({ engine: { nunjucks: (): string => 'wrapped' }, viewExt: 'tpl' });

    // When
    const response = await app.inject('/page');

    // Then
    expect(response.body).toBe('wrapped');
  });

  it('refuses nunjucks by its name', () => {
    expect(() => app.setViewEngine('nunjucks')).toThrow('nunjucks');
  });

  it('gives each request its own locals', async () => {
    // Given
    app.setLocal('user', 'nobody').setLocal('unused', true);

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

  it('answers 500 when the send() of middleware fails late', async () => {
    // Given
    let isFirst = true;

    app.use((_request: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
      const send = response.send.bind(response);

      Object.assign(response, {
        send: async (body: string): Promise<unknown> => {
          await Promise.resolve();

          if (!isFirst) return send(body);

          isFirst = false;

          throw new TypeError('not stored');
        },
      });

      next();
    });

    await useEngine({ engine: { tpl: (): string => 'x' } });

    // When
    const response = await app.inject('/page');

    // Then
    expect(response.statusCode).toBe(500);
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
