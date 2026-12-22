import { Readable } from 'node:stream';

import { Controller, Get, HttpStatus, Logger, Module, Post, UseInterceptors } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FileInterceptor } from '@nestjs/platform-express';

import request from 'supertest';

import { BunAdapter } from '../src/adapters/bun.adapter.ts';
import { UnsupportedFeatureError } from '../src/errors/unsupported-feature.error.ts';
import type { BunHttpRequest, BunHttpResponse, NestBunApplication } from '../src/index.ts';
import type { NextFunction } from '../src/types/route.ts';

const checked = jest.fn();

@Controller()
class FilesController {
  @Get('health')
  public check(): string {
    checked();

    return 'ok';
  }

  @Post('upload')
  @UseInterceptors(FileInterceptor('file'))
  public upload(): string {
    return 'saved';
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
    ['trustProxy', { trustProxy: true }],
    ['maxParamLenght', { maxParamLenght: 5 }],
  ])('refuses the unknown option %s', (_name, options: object) => {
    expect(() => new BunAdapter({ ...options })).toThrow(UnsupportedFeatureError);
  });

  it('takes an unknown option that is undefined, as a config may leave it', () => {
    const unset: object = { trustProxy: undefined };

    expect(() => new BunAdapter({ ...unset })).not.toThrow();
  });

  it.each(['upgrade', 'request', 'connection'])(
    'refuses a listener of the server for "%s", which it never emits',
    async (event) => {
      const app = await createApp();

      expect(() => app.getHttpServer().on(event, () => undefined)).toThrow(UnsupportedFeatureError);

      expect(() => app.getHttpServer().once(event, () => undefined)).toThrow(
        UnsupportedFeatureError,
      );

      await app.close();
    },
  );

  it.each([
    ['application', { settings: {} }],
    ['router', { stack: [] }],
  ])('refuses a mounted Express %s', async (_kind, members) => {
    const app = await createApp();
    const mounted = Object.assign(() => undefined, { handle: () => undefined, ...members });

    expect(() => app.use('/admin', mounted)).toThrow(UnsupportedFeatureError);

    await app.close();
  });

  it('takes middleware that has a handle() of its own', async () => {
    const app = await createApp();

    expect(() =>
      app.use(Object.assign(() => undefined, { handle: () => undefined })),
    ).not.toThrow();

    await app.close();
  });

  it('refuses the hooks of instrumentation tools', () => {
    const adapter = new BunAdapter();

    expect(() => {
      adapter.setOnRequestHook();
    }).toThrow(UnsupportedFeatureError);

    expect(() => {
      adapter.setOnResponseHook();
    }).toThrow(UnsupportedFeatureError);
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

  it('answers 500 and names the gap when a stream is piped into the response later', async () => {
    // Given: as express.static does, from a callback of the file system
    app.use('/files', (_request: unknown, response: NodeJS.WritableStream) => {
      setTimeout(() => {
        Readable.from(['a', 'b']).pipe(response);
      }, 1);
    });

    await app.init();

    // When
    const file = await request(app.getHttpServer()).get('/files/a.txt');
    const health = await request(app.getHttpServer()).get('/health');

    // Then
    expect(file.status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(health.text).toBe('ok');
    expect(listErrors()).toContain('response.on()');
  });

  it.each([
    'on',
    'once',
    'addListener',
    'prependListener',
    'write',
    'writeHead',
    'flushHeaders',
    'setTimeout',
    'destroy',
  ] as const)('answers 500 and names response.%s()', async (method) => {
    // Given
    app.use((_request: unknown, response: BunHttpResponse) => {
      response[method]();
    });

    await app.init();

    // When
    const { status } = await request(app.getHttpServer()).get('/health');

    // Then
    expect(status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(listErrors()).toContain(`response.${method}()`);
  });

  it('answers 500 and names the gap for an upload through multer', async () => {
    // Given
    await app.init();

    // When
    const { status } = await request(app.getHttpServer())
      .post('/upload')
      .attach('file', Buffer.from('text'), 'a.txt');

    // Then
    expect(status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(listErrors()).toContain('UnsupportedFeatureError');
  });

  it.each(['on', 'once', 'addListener', 'read', 'resume', 'pipe'] as const)(
    'answers 500 and names the gap when middleware reads the request with %s()',
    async (method) => {
      // Given
      app.use((incoming: BunHttpRequest) => {
        incoming[method](undefined);
      });

      await app.init();

      // When
      const { status } = await request(app.getHttpServer()).post('/upload');

      // Then
      expect(status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
      expect(listErrors()).toContain('Reading the request as a stream');
    },
  );

  it('ignores what a library does after the refusal, and logs one error', async () => {
    // Given
    app.use((incoming: BunHttpRequest, response: BunHttpResponse) => {
      setTimeout(() => {
        response.set('cache-control', 'max-age=60').once().json({ late: true });
        response.set('etag', 'x').status(HttpStatus.OK).send('later');
        response.write();
        response.off().removeListener().emit();
        incoming.on().removeListener();
      }, 1);
    });

    await app.init();

    // When
    const response = await request(app.getHttpServer()).get('/health');

    // Then
    expect(response.status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(response.text).toBe('');
    expect(response.headers).not.toHaveProperty('cache-control');
    expect(errors).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['response.on("finish")', (_i: BunHttpRequest, r: BunHttpResponse): unknown => r.on('finish')],
    [
      'response.once("close")',
      (_i: BunHttpRequest, r: BunHttpResponse): unknown => r.once('close'),
    ],
    ['response.on("end")', (_i: BunHttpRequest, r: BunHttpResponse): unknown => r.on('end')],
    ['request.on("data")', (i: BunHttpRequest): unknown => i.on()],
  ])('does not run the route after %s and next()', async (_call, act) => {
    // Given
    app.use((incoming: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
      act(incoming, response);
      next();
    });

    await app.init();

    // When
    const { status } = await request(app.getHttpServer()).get('/health');

    // Then
    expect(status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(checked).not.toHaveBeenCalled();
    expect(errors).toHaveBeenCalledTimes(1);
  });

  it('answers 500 when middleware drops the request with destroy()', async () => {
    // Given
    app.use((incoming: BunHttpRequest) => {
      incoming.destroy();
    });

    await app.init();

    // When
    const { status } = await request(app.getHttpServer()).get('/health');

    // Then
    expect(status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(listErrors()).toContain('Reading the request as a stream');
  });

  it.each([
    [
      'the response',
      (_incoming: BunHttpRequest, response: BunHttpResponse): unknown => response.on('close'),
    ],
    ['the request', (incoming: BunHttpRequest): unknown => incoming.on('close')],
  ])('keeps the process when middleware listens to %s in a callback', async (_name, listen) => {
    // Given: an error in a callback would end the process
    app.use((incoming: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
      setTimeout(() => {
        listen(incoming, response);
        next();
      }, 1);
    });

    await app.init();

    // When
    const { status } = await request(app.getHttpServer()).get('/health');

    // Then
    expect(status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(checked).not.toHaveBeenCalled();
  });

  it.each(['close', 'aborted'])(
    'runs no route when a guard waits for "%s" of the request',
    async (event) => {
      // Given
      app.useGlobalGuards({
        canActivate: (context): boolean => {
          context.switchToHttp().getRequest<BunHttpRequest>().on(event);

          return true;
        },
      });

      await app.init();

      // When
      const { status } = await request(app.getHttpServer()).get('/health');

      // Then
      expect(status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
      expect(checked).not.toHaveBeenCalled();
    },
  );

  it('reaches no other route once a handler was refused', async () => {
    // Given
    const adapter = app.getHttpAdapter();

    adapter.get('/files/:id', (incoming: BunHttpRequest, _response, next) => {
      incoming.read();
      next?.();
    });

    adapter.get('/files/{*path}', () => {
      checked();
    });

    await app.init();

    // When
    const { status } = await request(app.getHttpServer()).get('/files/a');

    // Then
    expect(status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(checked).not.toHaveBeenCalled();
  });

  it('refuses once when a replaced end() asks for something unsupported too', async () => {
    // Given
    app.use((_request: unknown, response: BunHttpResponse) => {
      const end = response.end.bind(response);

      response.end = (...args): BunHttpResponse => {
        if (!response.headersSent) response.writeHead();

        return end(...args);
      };

      response.write();
    });

    await app.init();

    // When
    const { status } = await request(app.getHttpServer()).get('/health');

    // Then
    expect(status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(errors).toHaveBeenCalledTimes(1);
  });

  it('does nothing in the stream methods that have nothing to undo', async () => {
    // Given
    app.use((incoming: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
      incoming.unpipe().pause().off().removeListener();
      response.off().removeListener().removeAllListeners().emit();
      response.cork();
      response.uncork();
      response.set('x-count', incoming.listeners().length + response.listenerCount());
      next();
    });

    await app.init();

    // When
    const response = await request(app.getHttpServer()).get('/health');

    // Then
    expect(response.text).toBe('ok');
    expect(response.headers).toHaveProperty('x-count', '0');
  });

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

    await app.listen(0);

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
