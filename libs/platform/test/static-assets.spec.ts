import { appendFileSync } from 'node:fs';
import { chmod, mkdir, rm, symlink, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { ArgumentsHost, INestApplication } from '@nestjs/common';
import { Controller, Get, Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { NodeAdapter } from '@nestjs/platform-node';

import { ResponseStream } from '../src/adapters/response-stream.ts';
import { StaticAssets } from '../src/adapters/static-assets.ts';
import { InvalidAdapterOptionError } from '../src/errors/invalid-adapter-option.error.ts';
import { InvalidSendFileError } from '../src/errors/invalid-send-file.error.ts';
import type {
  BunHttpRequest,
  BunHttpResponse,
  NestBunApplication,
  BunStaticAssetsOptions,
} from '../src/index.ts';
import { BunAdapter } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';
import { RawHttp } from '../src/testing/raw-http.ts';
import type { NextFunction } from '../src/types/route.ts';

@Controller()
class PagesController {
  @Get('api')
  public answer(): string {
    return 'route';
  }

  @Get('assets/:name')
  public answerBelow(): string {
    return 'route below the prefix';
  }
}

@Module({ controllers: [PagesController] })
class PagesModule {}

const root = join(tmpdir(), `assets-${Bun.randomUUIDv7()}`);
const folder = join(root, 'public');

const shown = [
  'accept-ranges',
  'allow',
  'cache-control',
  'content-length',
  'content-range',
  'content-type',
  'etag',
  'last-modified',
  'location',
  'x-own',
];

const read = async (response: Response, app: INestApplication): Promise<object> => ({
  status: response.status,

  // The note of a redirect is our own
  text: response.status === 301 ? '' : await response.text(),
  headers: Object.fromEntries(
    shown
      .filter((name) => response.status !== 301 || name === 'location')
      .map((name) => [name, response.headers.get(name)]),
  ),
  isListening: app.getHttpServer().listening,
});

const ask = async (app: INestApplication, path: string, init: RequestInit = {}): Promise<object> =>
  read(await fetch(`${await app.getUrl()}${path}`, { redirect: 'manual', ...init }), app);

describe('app.useStaticAssets()', () => {
  let bun: NestBunApplication;
  let node: NestNodeApplication;
  let errors: ReturnType<typeof jest.spyOn>;

  beforeAll(async () => {
    await mkdir(join(folder, 'docs'), { recursive: true });
    await mkdir(join(folder, 'empty'));
    await mkdir(join(folder, '.git'));

    await Promise.all([
      Bun.write(join(root, 'secret.txt'), 'secret'),
      Bun.write(join(folder, 'app.js'), 'let a = 1;'),
      Bun.write(join(folder, 'about.html'), '<p>about</p>'),
      Bun.write(join(folder, 'page.v2.html'), '<p>page</p>'),
      Bun.write(join(folder, 'a b.txt'), 'space'),
      Bun.write(join(folder, 'docs', 'index.html'), '<p>docs</p>'),
      Bun.write(join(folder, '.env'), 'KEY=1'),
      Bun.write(join(folder, 'locked.txt'), 'locked'),
      Bun.write(join(folder, '.git', 'config'), 'git'),
    ]);

    // Whole milliseconds, which every runtime rounds alike
    await Promise.all(
      ['app.js', 'about.html', 'a b.txt', 'docs/index.html', '.env', '.git/config'].map((name) =>
        utimes(join(folder, name), 1_700_000_000, 1_700_000_000),
      ),
    );

    await chmod(join(folder, 'locked.txt'), 0);
    await symlink(join(folder, 'app.js'), join(folder, 'link.js'));
  });

  afterAll(async () => {
    await rm(root, { recursive: true });
  });

  beforeEach(async () => {
    errors = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    bun = await NestFactory.create<NestBunApplication>(PagesModule, new BunAdapter(), {
      logger: false,
      abortOnError: false,
    });

    node = await NestFactory.create<NestNodeApplication>(PagesModule, new NodeAdapter(), {
      logger: false,
    });
  });

  afterEach(async () => {
    errors.mockRestore();
    await Promise.all([bun.close(), node.close()]);
  });

  const listen = async (options: BunStaticAssetsOptions, path = folder): Promise<void> => {
    bun.useStaticAssets(path, options);

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the same options by another type
    node.useStaticAssets(path, options as Parameters<typeof node.useStaticAssets>[1]);
    await Promise.all([bun.listen(0, Loopback.host), node.listen(0, Loopback.host)]);
  };

  it.each<[string, BunStaticAssetsOptions, RequestInit]>([
    ['/app.js', {}, {}],
    ['/app.js?v=1', {}, {}],
    ['/a%20b.txt', {}, {}],
    ['/link.js', {}, {}],
    ['/app.js', {}, { method: 'HEAD' }],
    ['/app.js', {}, { method: 'POST' }],
    ['/app.js', { fallthrough: false }, { method: 'POST' }],
    ['/app.js', {}, { headers: { range: 'bytes=0-2' } }],
    ['/app.js', { maxAge: '1d', immutable: true }, {}],
    ['/app.js', { etag: false, lastModified: false, cacheControl: false }, {}],
    ['/api', {}, {}],
    ['/none.js', {}, {}],
    ['/none.js', { fallthrough: false }, {}],
    ['/docs', {}, {}],
    ['/docs?a=1', {}, {}],
    ['/docs?a=1?b', {}, {}],
    ['/docs/', { index: false }, {}],
    ['/docs', { redirect: false }, {}],
    ['/docs/', {}, {}],
    ['/docs/index.html', {}, {}],
    ['/empty/', {}, {}],
    ['/', {}, {}],
    ['/.env', {}, {}],
    ['/.git/config', {}, {}],
    ['/.env', { dotfiles: 'allow' }, {}],
    ['/.env', { dotfiles: 'deny', fallthrough: false }, {}],
    ['/%2e%2e/secret.txt', {}, {}],
    ['/..%2fsecret.txt', {}, {}],
    ['/..%2fsecret.txt', { fallthrough: false }, {}],
    ['/docs%2findex.html', {}, {}],
    ['/docs//index.html', {}, {}],
    ['/docs%5cindex.html', {}, {}],
    ['/%64ocs/index%2ehtml', {}, {}],
    ['/%', {}, {}],
    ['/app.js%00.txt', {}, {}],
    ['/app.js/', {}, {}],
    ['/assets/app.js', { prefix: '/assets' }, {}],
    ['/assets/other', { prefix: '/assets' }, {}],
    ['/assets', { prefix: '/assets' }, {}],
    ['/app.js', { prefix: '/assets' }, {}],
  ])('answers %s with %j as serve-static does (%j)', async (path, options, init) => {
    // Given
    await listen(options);

    // When
    const actual = await ask(bun, path, init);

    // Then
    expect(actual).toEqual(await ask(node, path, init));
  });

  it.each([null, 0, ''])('takes %p for "fallthrough" and "redirect" as not set', async (unset) => {
    // Given
    Reflect.apply(bun.useStaticAssets.bind(bun), undefined, [
      folder,
      { fallthrough: unset, redirect: unset },
    ]);

    await bun.init();

    // When
    const [route, inner] = await Promise.all([bun.inject('/api'), bun.inject('/docs')]);

    // Then
    expect([route.body, inner.statusCode]).toEqual(['route', 301]);
  });

  it.each<[string, string, BunStaticAssetsOptions]>([
    ['/app.js', 'app.js', { prefix: '/app.js' }],
    ['/app.js?v=1', 'app.js', { prefix: '/app.js', fallthrough: false }],
    ['/app.js/', 'app.js', { prefix: '/app.js' }],
    ['/start', 'link.js', { prefix: '/start' }],
    ['/hidden', '.env', { prefix: '/hidden' }],
    ['/about', 'about', { prefix: '/about', extensions: ['htm', 'html'] }],
    ['/docs', 'docs/', { prefix: '/docs', extensions: ['html'], redirect: false }],
    ['/page', 'page.v2', { prefix: '/page', extensions: ['html'] }],
    ['/none', 'none/', { prefix: '/none', extensions: ['html'] }],
  ])('answers %s with the file %s and %j as serve-static does', async (path, name, options) => {
    // Given
    await listen(options, join(folder, name));

    // When
    const actual = await ask(bun, path, {});

    // Then
    expect(actual).toEqual(await ask(node, path, {}));
  });

  it.each<[string, BunStaticAssetsOptions, RequestInit, number]>([
    ['/app.js', {}, { headers: { range: 'bytes=99-' } }, 416],
    ['/assets/app.js', { prefix: 'assets' }, {}, 200],
  ])('answers %s with %j and %j by itself', async (path, options, init, status) => {
    // Given
    bun.useStaticAssets(folder, options);
    await bun.listen(0, Loopback.host);

    // When
    const response = await fetch(`${await bun.getUrl()}${path}`, init);

    // Then
    expect(response.status).toBe(status);
    expect(await response.text()).not.toContain('secret');
  });

  it.each([
    'docs/index.html',
    '%64ocs/index.html',
    'docs%2findex.html',
    'docs%5cindex.html',
    'docs//index.html',
    '/docs/index.html',
    './/docs/index.html',
    '.%2fdocs/index.html',
    'empty/..%2fdocs/index.html',
    'docs/%2e/index.html',
  ])('shows no file of a guarded folder for /files/%s', async (path) => {
    // Given
    bun.use('/files/docs', (_request: BunHttpRequest, response: BunHttpResponse) => {
      response.status(401).end('guarded');
    });

    bun.useStaticAssets(folder, { prefix: '/files' });
    await bun.listen(0, Loopback.host);

    // When
    const answer = await RawHttp.send(
      Loopback.readPort(bun.getHttpServer()),
      `GET /files/${path} HTTP/1.1\r\nHost: h.test`,
    );

    // Then
    expect(answer).not.toContain('<p>docs</p>');
  });

  it('answers 304 to a client that has the file', async () => {
    // Given
    await listen({});

    const origin = await bun.getUrl();
    const etag = (await fetch(`${origin}/app.js`)).headers.get('etag') ?? '';

    // When
    const response = await fetch(`${origin}/app.js`, { headers: { 'if-none-match': etag } });

    // Then
    expect(response.status).toBe(304);
  });

  it('redirects within the host also when middleware wrote the URL', async () => {
    // Given
    bun.use((request: BunHttpRequest, _response: BunHttpResponse, next: NextFunction) => {
      request.originalUrl = '//evil.example/docs';
      next();
    });

    bun.useStaticAssets(folder);
    await bun.init();

    // When
    const response = await bun.inject('/docs');

    // Then
    expect(response.statusCode).toBe(301);
    expect(response.headers['location']).toBe('/evil.example/docs/');
  });

  it.each(['//docs/index.html', '/empty/../docs/index.html', '/./docs/index.html'])(
    'gives no file to a URL that middleware rewrote to %s',
    async (url) => {
      // Given
      const assets = new StaticAssets(folder, {});

      bun.use((request: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
        request.url = url;
        void assets.handle(request, response, next);
      });

      await bun.init();

      // When
      const response = await bun.inject('/docs/index.html');

      // Then
      expect(response.body).not.toContain('<p>docs</p>');
    },
  );

  it('cuts an answer that middleware has begun for a folder and nobody ends', async () => {
    // Given
    const wait = Number(Reflect.get(ResponseStream, 'silentMs'));

    Reflect.set(ResponseStream, 'silentMs', 100);

    bun.use((_request: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
      response.write('begun');
      next();
    });

    bun.useStaticAssets(folder);
    await bun.listen(0, Loopback.host);

    // When
    const outcome = fetch(`${await bun.getUrl()}/docs`).then((response) => response.text());

    // Then
    await expect(outcome).rejects.toThrow('closed');
    Reflect.set(ResponseStream, 'silentMs', wait);
  });

  it('leaves the answer of other middleware alone', async () => {
    // Given
    bun.use((_request: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
      next();
      response.status(503).end();
    });

    bun.useStaticAssets(folder);
    await bun.init();

    // When
    const response = await bun.inject('/docs');

    // The disk is read after the answer
    await Bun.sleep(20);

    // Then
    expect(response.statusCode).toBe(503);
    expect(errors).not.toHaveBeenCalled();
  });

  it('answers 500 for a file it may not read', async () => {
    // Given
    bun.useStaticAssets(folder);
    await bun.init();

    // When / Then
    expect((await bun.inject('/locked.txt')).statusCode).toBe(500);
  });

  it('shows exception filters the whole URL', async () => {
    // Given
    const urls: string[] = [];

    bun.useGlobalFilters({
      catch: (_error: unknown, host: ArgumentsHost): void => {
        const http = host.switchToHttp();

        urls.push(http.getRequest<BunHttpRequest>().url);
        http.getResponse<BunHttpResponse>().status(418).end();
      },
    });

    bun.useStaticAssets(folder, { prefix: '/files' });
    await bun.init();

    // When
    const response = await bun.inject({ url: '/files/app.js', headers: { range: 'bytes=99-' } });

    // Then
    expect(response.statusCode).toBe(418);
    expect(urls).toEqual(['/files/app.js']);
  });

  it('takes one extension without a list', async () => {
    // Given
    const options: object = { extensions: 'html' };

    bun.useStaticAssets(folder, options);
    await bun.init();

    // When / Then
    expect((await bun.inject('/about')).body).toBe('<p>about</p>');
  });

  it('does not take a file that cannot be read for a missing one, as serve-static', async () => {
    // Given
    await listen({ extensions: ['txt', 'html'] });

    // When
    const [actual, expected] = await Promise.all(
      [bun, node].map((app) => fetch(`${Loopback.buildOrigin(app.getHttpServer())}/locked`)),
    );

    // Then
    expect(actual?.status).toBe(expected?.status);
    expect(actual?.status).not.toBe(404);
  });

  it('goes on after a link that leads nowhere, as serve-static', async () => {
    // Given
    await symlink('circle.txt', join(folder, 'circle.txt'));
    await Bun.write(join(folder, 'circle.html'), 'circle');
    await utimes(join(folder, 'circle.html'), 1_700_000_000, 1_700_000_000);
    await listen({ extensions: ['txt', 'html'] });

    // When
    const [actual, expected] = await Promise.all([bun, node].map((app) => ask(app, '/circle')));

    // Then
    expect(actual).toEqual(expected ?? {});
    expect(actual).toHaveProperty('status', 200);
  });

  it('does not redirect when only a longer name is that of a folder, as serve-static', async () => {
    // Given
    await mkdir(join(folder, 'api.html'));
    await listen({ extensions: ['html'] });

    // When
    const [actual, expected] = await Promise.all([bun, node].map((app) => ask(app, '/api')));

    // Then
    expect(actual).toEqual(expected ?? {});
    expect(actual).toHaveProperty('text', 'route');
  });

  it('tries the extensions in turn', async () => {
    // Given
    bun.useStaticAssets(folder, { extensions: ['htm', 'html'] });
    await bun.init();

    // When
    const found = await bun.inject('/about');
    const missing = await bun.inject('/abou');
    const folderPath = await bun.inject('/docs');

    // Then
    expect(found.body).toBe('<p>about</p>');
    expect(missing.statusCode).toBe(404);
    expect(folderPath.headers['location']).toBe('/docs/');
  });

  it('sets the headers of the application before its own', async () => {
    // Given
    const seen: unknown[] = [];

    bun.useStaticAssets(folder, {
      setHeaders: (response, path, stats) => {
        seen.push(path, stats.size);
        response.setHeader('X-Own', '1').setHeader('Cache-Control', 'no-store');
      },
    });

    await bun.init();

    // When
    const response = await bun.inject('/app.js');
    const route = await bun.inject('/api');

    // Then
    expect(seen).toEqual([join(folder, 'app.js'), 10]);
    expect(response.headers).toMatchObject({ 'x-own': '1', 'cache-control': 'no-store' });
    expect(route.headers['x-own']).toBeUndefined();
  });

  it('answers 500 without the headers of a setHeaders() that throws', async () => {
    // Given
    bun.use((_request: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
      response.setHeader('X-Own', 'before');
      next();
    });

    bun.useStaticAssets(folder, {
      setHeaders: (response) => {
        response.setHeader('X-Own', 'hook').setHeader('Cache-Control', 'immutable');

        throw new TypeError('broken');
      },
    });

    await bun.init();

    // When
    const response = await bun.inject('/app.js');

    // Then
    expect(response.statusCode).toBe(500);
    expect(response.headers['x-own']).toBe('before');
    expect(response.headers['cache-control']).toBeUndefined();
  });

  it('reports the error of a setHeaders() that answers and then throws', async () => {
    // Given
    const failure = new TypeError('broken');
    const seen: unknown[] = [];

    bun.useGlobalFilters({
      catch: (error: unknown): void => {
        seen.push(error);
      },
    });

    bun.useStaticAssets(folder, {
      setHeaders: (response) => {
        response.status(202).end('mine');

        throw failure;
      },
    });

    await bun.init();

    // When
    const response = await bun.inject('/app.js');

    await Bun.sleep(1);

    // Then
    expect(response.statusCode).toBe(202);
    expect(seen).toEqual([failure]);
  });

  it.each<[Partial<BunStaticAssetsOptions>, Record<string, string>, string]>([
    [{}, { range: 'bytes=0-' }, 'bytes 0-3/4'],
    [{ start: 0, end: 3 }, {}, 'null'],
  ])(
    'sends no more of a file that grows than %p and %p ask for',
    async (options, headers, range) => {
      // Given
      const path = join(folder, 'grows.log');

      await Bun.write(path, 'four');

      bun.useStaticAssets(folder, {
        ...options,
        setHeaders: () => {
          appendFileSync(path, 'more');
        },
      });

      await bun.listen(0, Loopback.host);

      // When
      const response = await fetch(`${await bun.getUrl()}/grows.log`, { headers });

      // Then
      expect(await response.text()).toBe('four');
      expect(String(response.headers.get('content-range'))).toBe(range);
    },
  );

  it('logs what an async setHeaders() rejects with', async () => {
    // Given
    const failure = new TypeError('broken');

    bun.useStaticAssets(folder, {
      // oxlint-disable-next-line typescript/no-misused-promises -- what applications do anyway
      setHeaders: async () => {
        await Promise.reject(failure);
      },
    });

    await bun.init();

    // When
    const response = await bun.inject('/app.js');

    // Then
    expect(response.statusCode).toBe(200);
    expect(errors).toHaveBeenCalledWith(failure);
  });

  it.each<[string, BunStaticAssetsOptions, string]>([
    ['redirects to', {}, '/closed'],
    ['gives an index of', {}, '/closed/'],
    ['passes on', { redirect: false }, '/closed'],
  ])('%s a folder that may be entered but not listed', async (_what, options, path) => {
    // Given
    const closed = join(folder, 'closed');

    await Bun.write(join(closed, 'index.html'), 'index');
    await chmod(closed, 0o311);
    await listen(options);

    // When
    const ask = async (origin: string): Promise<unknown[]> => {
      const { status, headers } = await fetch(`${origin}${path}`, { redirect: 'manual' });

      return [status, headers.get('location')];
    };

    const [actual, expected] = await Promise.all(
      [bun, node].map((app) => ask(Loopback.buildOrigin(app.getHttpServer()))),
    );

    // Then
    await chmod(closed, 0o755);
    await rm(closed, { recursive: true });
    expect(actual).toEqual(expected);
  });

  it.each([
    ['', {}],
    ['public', { setHeaders: 'x' }],
  ])('refuses the folder %j with %j', (path, options: object) => {
    expect(() => bun.useStaticAssets(path, options)).toThrow(InvalidAdapterOptionError);
    expect(() => bun.useStaticAssets(path, options)).toThrow('of useStaticAssets()');
  });

  it.each([
    [
      { dotfile: 'deny' },
      'it takes "prefix", "fallthrough", "redirect", "setHeaders", "dotfiles", "maxAge"',
    ],
    [{ headers: {} }, 'use "setHeaders"'],
    [{ root: '/' }, 'give the folder first'],
  ])('has no option as in %p, and tells so', (options: object, hint) => {
    // When
    const call = (): unknown => bun.useStaticAssets(folder, options);

    // Then
    expect(call).toThrow(`useStaticAssets() has no option "${Object.keys(options).join()}"`);
    expect(call).toThrow(hint);
  });

  it.each([
    ['missing', 1],
    ['app.js', 0],
    ['docs', 0],
  ])('given %s of the folder, warns %i times that it does not exist', (name, times) => {
    // Given
    const warnings = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const path = join(folder, name);

    // When
    bun.useStaticAssets(path);

    // Then
    const { calls } = warnings.mock;

    warnings.mockRestore();
    expect(calls).toHaveLength(times);

    expect(calls.join()).toContain(
      times === 0 ? '' : `"${path}" of useStaticAssets() does not exist`,
    );
  });

  it.each<object>([{ extensions: null }, { extensions: [1] }])('refuses %p', (options) => {
    expect(() => bun.useStaticAssets(folder, options)).toThrow(InvalidSendFileError);
  });
});
