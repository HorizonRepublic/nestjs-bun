import { Body, Controller, Get, Module, Post } from '@nestjs/common';
import type { CanActivate, ExceptionFilter } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';
import type {
  BunAdapterOptions,
  BunHttpResponse,
  InjectOptions,
  NestBunApplication,
} from '@nestjs-bun/platform';

import { RunningExample } from '../../support/running-example.ts';
import { PhotosController } from './photos.controller.ts';

@Controller()
class EchoController {
  @Get('long/:name')
  public read(): string {
    return 'read';
  }

  @Post()
  public echo(@Body() body: unknown): unknown {
    return body;
  }
}

@Module({ controllers: [EchoController, PhotosController] })
class EchoModule {}

const start = async (options?: BunAdapterOptions): Promise<NestBunApplication> =>
  NestFactory.create(EchoModule, new BunAdapter(options), {
    logger: false,
    abortOnError: false,
  });

const json = { 'content-type': 'application/json' };
const form = { 'content-type': 'application/x-www-form-urlencoded' };

describe('Reference / platform', () => {
  let app: NestBunApplication;

  beforeEach(async () => {
    app = await start();
  });

  afterEach(async () => {
    await app.close();
  });

  it('shows a start that works', async () => {
    await using example = await RunningExample.start(
      'reference/platform/main.ts',
    );

    expect((await example.fetch(`/cats/${'a'.repeat(500)}`)).status).toBe(200);
    expect((await example.fetch(`/cats/${'a'.repeat(501)}`)).status).toBe(414);
  });

  it('tells the defaults that can be asked for', () => {
    const server = app.getHttpServer();

    expect(server).toMatchObject({
      keepAliveTimeout: 10_000,
      requestTimeout: 60_000,
      headersTimeout: 10_000,
      timeout: 0,
      maxRequestsPerSocket: 0,
      listening: false,
    });

    expect(app.getHttpAdapter().getType()).toBe('node');
  });

  it.each([
    [
      { idleTimeout: 30 },
      'Option "idleTimeout" of BunAdapter is invalid: got 30',
    ],
    [{ idleTimeout: 255_001 }, 'to 255000'],
    [{ bodyTimeout: 255_001 }, 'to 255000'],
    [{ maxPathSegments: 100 }, 'an integer from 1 to 99'],
    [{ shutdownTimeout: -1 }, 'milliseconds from 0, or Infinity'],
    [Object({ trustProxies: true }), 'BunAdapter has no option "trustProxies"'],
  ])('stops the start for %j', (options, message) => {
    expect(() => new BunAdapter(options)).toThrow(message);
  });

  it('leaves out the guards of Nest for routes of the adapter', async () => {
    const guard: CanActivate = { canActivate: () => false };

    app.useGlobalGuards(guard);

    app.getHttpAdapter().get('/health', (_request, response) => {
      response.send('ok');
    });

    await app.init();

    expect((await app.inject('/health')).body).toBe('ok');
    expect((await app.inject('/long/a')).statusCode).toBe(403);
  });

  it('has no body parsers with bodyParser: false', async () => {
    const closed = await NestFactory.create(EchoModule, new BunAdapter(), {
      logger: false,
      bodyParser: false,
    });

    await closed.init();

    const request = {
      method: 'POST',
      url: '/',
      payload: { name: 'Tom' },
    } as const;

    expect((await closed.inject(request)).body).toBe('');
    await app.init();
    expect((await app.inject(request)).json()).toEqual({ name: 'Tom' });
    await closed.close();
  });

  it.each(['/long/a', '/photos/Tom', '/none'])(
    'answers %s the same without fastRoutes',
    async (url) => {
      const other = await start({ fastRoutes: false });

      await other.init();
      await app.init();

      const [one, two] = [await app.inject(url), await other.inject(url)];

      expect([two.statusCode, two.body]).toEqual([one.statusCode, one.body]);

      await other.close();
    },
  );

  it('runs the hooks around a request', async () => {
    const seen: string[] = [];
    const adapter = app.getHttpAdapter();

    if (!(adapter instanceof BunAdapter)) throw new TypeError('Not our adapter');

    const { promise, resolve } = Promise.withResolvers<void>();

    adapter.setOnRequestHook((request, _response, done) => {
      seen.push(`request ${request.url}`);
      done();
    });

    adapter.setOnResponseHook((_request, response) => {
      seen.push(`response ${response.statusCode}`);
      resolve();
    });

    await app.init();
    await app.inject('/long/a');
    await promise;

    expect(seen).toEqual(['request /long/a', 'response 200']);
  });

  it('returns the application from all methods but setLocal()', () => {
    const adapter: unknown = app.getHttpAdapter();

    expect(app.useBodyParser('text')).toBe(app);
    expect(app.useStaticAssets('photos')).toBe(app);
    expect(app.setBaseViewsDir('views')).toBe(app);
    expect(app.setLocal('site', 'Cats')).toBe(Object(adapter));
  });

  it('answers a missing photo from the callback', async () => {
    await app.init();

    const response = await app.inject('/photos/Tom');

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ message: 'No photo of Tom' });
  });

  it.each<[string, string, number, string, InjectOptions]>([
    [
      'broken JSON',
      'entity.parse.failed',
      400,
      'The body is not valid JSON',
      { headers: json, payload: '{' },
    ],
    [
      'a large body',
      'entity.too.large',
      413,
      'request entity too large',
      { headers: json, payload: 'a'.repeat(102_401) },
    ],
    [
      'many fields',
      'parameters.too.many',
      413,
      'too many parameters',
      { headers: form, payload: 'a&'.repeat(1000) },
    ],
    [
      'a charset',
      'charset.unsupported',
      415,
      'unsupported charset "LATIN1"',
      {
        headers: { 'content-type': 'application/json; charset=latin1' },
        payload: '{}',
      },
    ],
    [
      'an encoding',
      'encoding.unsupported',
      415,
      'content encoding unsupported',
      { headers: { ...json, 'content-encoding': 'x' }, payload: '{}' },
    ],
    [
      'broken gzip',
      'stream.error',
      400,
      'invalid compressed body',
      { headers: { ...json, 'content-encoding': 'gzip' }, payload: '{}' },
    ],
    [
      'a wrong length',
      'request.size.invalid',
      400,
      'request size did not match content length',
      { headers: { ...json, 'content-length': 5 }, payload: '{}' },
    ],
  ])(
    'refuses %s with the type %s',
    async (_what, type, statusCode, message, request) => {
      const caught: unknown[] = [];

      const filter: ExceptionFilter = {
        catch: (error: unknown, host) => {
          caught.push(error);
          host.switchToHttp().getResponse<BunHttpResponse>().sendStatus(500);
        },
      };

      app.useGlobalFilters(filter);
      await app.init();
      await app.inject({ method: 'POST', url: '/', ...request });

      expect(caught).toMatchObject([
        { status: statusCode, message, cause: { type } },
      ]);
    },
  );
});
