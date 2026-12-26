import { Controller, Get, HttpStatus, Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import request from 'supertest';

import { BunAdapter } from '../src/adapters/bun.adapter.ts';
import { UnknownOptionError } from '../src/errors/unknown-option.error.ts';
import { UnsupportedFeatureError } from '../src/errors/unsupported-feature.error.ts';
import type { BunHttpRequest, BunHttpResponse, NestBunApplication } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';
import type { NextFunction } from '../src/types/route.ts';

const checked = jest.fn();

@Controller()
class FilesController {
  @Get('health')
  public check(): string {
    checked();

    return 'ok';
  }
}

@Module({ controllers: [FilesController] })
class FilesModule {}

const createApp = (): Promise<NestBunApplication> =>
  NestFactory.create<NestBunApplication>(FilesModule, new BunAdapter(), {
    abortOnError: false,
    logger: false,
  });

describe('Unsupported features on BunAdapter, at startup', () => {
  it.each([
    ['http2', { http2: true }],
    ['maxParamLenght', { maxParamLenght: 5 }],
  ])('refuses the unknown option %s', (_name, options: object) => {
    expect(() => new BunAdapter({ ...options })).toThrow(UnknownOptionError);
  });

  it('takes an unknown option that is undefined, as a config may leave it', () => {
    const unset: object = { http2: undefined };

    expect(() => new BunAdapter({ ...unset })).not.toThrow();
  });

  it.each([
    ['upgrade', 'app.useWebSocketAdapter()'],
    ['checkContinue', 'is not supported'],
    ['clientError', 'is not supported'],
  ])('refuses a listener of the server for "%s", which it never emits', async (event, message) => {
    const app = await createApp();

    expect(() => app.getHttpServer().on(event, () => undefined)).toThrow(message);
    expect(() => app.getHttpServer().once(event, () => undefined)).toThrow(message);

    await app.close();
  });

  it.each([
    ['', (mounted: object): object => mounted],
    [
      ' within a router',
      (mounted: object): object =>
        Object.assign(() => undefined, { handle: () => undefined, stack: [{ handle: mounted }] }),
    ],
  ])('refuses a mounted Express application%s', async (_where, wrap) => {
    const app = await createApp();

    const mounted = wrap(Object.assign(() => undefined, { handle: () => undefined, settings: {} }));

    expect(() => app.use('/admin', Object(mounted))).toThrow(UnsupportedFeatureError);

    await app.close();
  });

  it.each([
    ['a pattern', /^\/a/],
    ['a list', ['/a', '/b']],
  ])('refuses %s as the path of a route', (_kind, path) => {
    const sut = Object(new BunAdapter());

    expect(() => {
      sut.get(path, () => undefined);
    }).toThrow(UnsupportedFeatureError);
  });

  it('takes middleware that has a handle() of its own', async () => {
    const app = await createApp();

    expect(() =>
      app.use(Object.assign(() => undefined, { handle: () => undefined })),
    ).not.toThrow();

    await app.close();
  });
});

describe('Unsupported features on BunAdapter, in a request', () => {
  let app: NestBunApplication;
  let errors: ReturnType<typeof jest.spyOn>;

  beforeEach(async () => {
    checked.mockReset();
    app = await createApp();
    errors = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    errors.mockRestore();
    await app.close();
  });

  const listErrors = (): string => errors.mock.calls.flat().map(String).join();

  it('tells a library whether the response is finished', async () => {
    // Given
    const seen: boolean[] = [];

    app.use((_request: unknown, response: BunHttpResponse) => {
      seen.push(response.finished);
      response.end();
      seen.push(response.finished);
    });

    await app.init();

    // When
    await request(app.getHttpServer()).get('/health');

    // Then
    expect(seen).toEqual([false, true]);
  });

  it.each([
    [
      'before next()',
      (incoming: BunHttpRequest, _response: BunHttpResponse, next: NextFunction): void => {
        Object.setPrototypeOf(incoming, {});
        next();
      },
      HttpStatus.INTERNAL_SERVER_ERROR,
    ],
    [
      'before a reply',
      (incoming: BunHttpRequest, response: BunHttpResponse): void => {
        Object.setPrototypeOf(incoming, {});
        response.send('x');
      },
      HttpStatus.OK,
    ],
  ])(
    'answers when middleware replaces the prototype of the request %s',
    async (_when, act, status) => {
      // Given
      app.use(act);
      await app.init();

      // When
      const response = await request(app.getHttpServer()).get('/health').timeout(2000);

      // Then
      expect(response.status).toBe(status);
    },
  );

  it('names Express when it replaces the prototypes, as inside a Nest consumer', async () => {
    // Given
    app.use(
      '/health',
      (incoming: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
        Object.setPrototypeOf(incoming, {});
        Object.setPrototypeOf(response, {});
        next();
      },
    );

    await app.init();

    // When
    const { status } = await request(app.getHttpServer()).get('/health').timeout(2000);

    // Then
    expect(status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(listErrors()).toContain('Express in a middleware');
  });

  it('keeps the type of a text that end() gets with an encoding', async () => {
    // Given
    app.use('/html', (_request: unknown, response: BunHttpResponse) => {
      response.set('content-type', 'text/html').end('\u00e9', 'utf8');
    });

    app.use('/latin', (_request: unknown, response: BunHttpResponse) => {
      response.end('\u00e9', 'latin1');
    });

    await app.listen(0, Loopback.host);

    const origin = await app.getUrl();

    // When
    const html = await fetch(`${origin}/html`);
    const latin = await fetch(`${origin}/latin`);

    // Then
    expect(html.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(await html.text()).toBe('\u00e9');
    expect(latin.headers.get('content-type')).toBe('text/plain');
    expect([...(await latin.bytes())]).toEqual([0xe9]);
  });

  it('lists the names of the headers', async () => {
    // Given
    const names: string[][] = [];

    app.use((_request: unknown, response: BunHttpResponse, next: NextFunction) => {
      names.push(response.getHeaderNames());
      response.set('x-a', '1');
      names.push(response.getHeaderNames());
      next();
    });

    await app.init();

    // When
    await request(app.getHttpServer()).get('/health');

    // Then
    expect(names).toEqual([[], ['x-a']]);
  });

  it('answers 500 when middleware replaces the prototype of the response', async () => {
    // Given
    app.use((_request: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
      Object.setPrototypeOf(response, {});
      next();
    });

    await app.init();

    // When
    const { status } = await request(app.getHttpServer()).get('/health');

    // Then
    expect(status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
  });

  it('ends with the arguments of Node, and calls the callback', async () => {
    // Given
    const done = jest.fn();

    app.use('/empty', (_request: unknown, response: BunHttpResponse) => {
      response.end(done);
    });

    app.use('/text', (_request: unknown, response: BunHttpResponse) => {
      response.end('a', done);
    });

    app.use('/encoded', (_request: unknown, response: BunHttpResponse) => {
      response.end('YQ==', 'BASE64', done);
    });

    // Wrappers written in JavaScript pass on a missing callback as null
    app.use('/null', (_request: unknown, response: BunHttpResponse) => {
      // @ts-expect-error -- the types do not allow it
      response.end('a', undefined, null);
      done();
    });

    app.use('/unknown', (_request: unknown, response: BunHttpResponse) => {
      response.end('a', 'none', done);
    });

    await app.init();

    const read = async (path: string): Promise<string> =>
      (await request(app.getHttpServer()).get(path)).text;

    // When / Then
    expect(await read('/empty')).toBe('');
    expect(await read('/text')).toBe('a');
    expect(await read('/encoded')).toBe('a');
    expect(await read('/unknown')).toBe('a');
    expect(await read('/null')).toBe('a');
    expect(done).toHaveBeenCalledTimes(5);
  });
});
