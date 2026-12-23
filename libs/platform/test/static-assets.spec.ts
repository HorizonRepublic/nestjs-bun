import { mkdir, rm, symlink, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { INestApplication } from '@nestjs/common';
import { Controller, Get, Logger, Module, Param } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { NodeAdapter } from '@nestjs/platform-node';

import { InvalidAdapterOptionError } from '../src/errors/invalid-adapter-option.error.ts';
import { InvalidSendFileError } from '../src/errors/invalid-send-file.error.ts';
import type {
  BunHttpRequest,
  BunHttpResponse,
  NestBunApplication,
  StaticAssetsOptions,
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
  public name(@Param('name') name: string): string {
    return `route ${name}`;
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
      Bun.write(join(folder, 'a b.txt'), 'space'),
      Bun.write(join(folder, 'docs', 'index.html'), '<p>docs</p>'),
      Bun.write(join(folder, '.env'), 'KEY=1'),
      Bun.write(join(folder, '.git', 'config'), 'git'),
    ]);

    // Whole milliseconds, which every runtime rounds alike
    await Promise.all(
      ['app.js', 'about.html', 'a b.txt', 'docs/index.html', '.env', '.git/config'].map((name) =>
        utimes(join(folder, name), 1_700_000_000, 1_700_000_000),
      ),
    );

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

  const listen = async (options: StaticAssetsOptions): Promise<void> => {
    bun.useStaticAssets(folder, options);

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the same options by another type
    node.useStaticAssets(folder, options as Parameters<typeof node.useStaticAssets>[1]);
    await Promise.all([bun.listen(0, Loopback.host), node.listen(0, Loopback.host)]);
  };

  it.each<[string, StaticAssetsOptions, RequestInit]>([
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

  it.each<[string, StaticAssetsOptions, RequestInit, number]>([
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

  it.each(['//evil.example/..%2fdocs', '//docs', '/\\docs', '///docs'])(
    'never redirects %s to another host',
    async (target) => {
      // Given
      await listen({});

      const port = Loopback.readPort(bun.getHttpServer());

      // When
      const answer = await RawHttp.send(port, `GET ${target} HTTP/1.1\r\nHost: h.test`);
      const location = /^location: (.*)$/im.exec(answer)?.[1] ?? '/';

      // Then
      expect(new URL(location, 'http://h.test').host).toBe('h.test');
    },
  );

  it('redirects within the host also when middleware wrote the URL', async () => {
    // Given
    bun.use((request: BunHttpRequest, _response: BunHttpResponse, next: NextFunction) => {
      request.url = '/docs';
      next();
    });

    bun.useStaticAssets(folder);
    await bun.listen(0, Loopback.host);

    // When
    const answer = await RawHttp.send(
      Loopback.readPort(bun.getHttpServer()),
      'GET //evil.example HTTP/1.1\r\nHost: h.test',
    );

    // Then
    expect(answer).not.toMatch(/^location: \/\//im);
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

  it('answers 500 when setHeaders() throws', async () => {
    // Given
    bun.useStaticAssets(folder, {
      setHeaders: () => {
        throw new TypeError('broken');
      },
    });

    await bun.init();

    // When
    const response = await bun.inject('/app.js');

    // Then
    expect(response.statusCode).toBe(500);
  });

  it.each([
    ['', {}],
    ['public', { setHeaders: 'x' }],
  ])('refuses the folder %j with %j', (path, options: object) => {
    expect(() => bun.useStaticAssets(path, options)).toThrow(InvalidAdapterOptionError);
  });

  it('refuses an option it does not know, such as a mistyped "dotfiles"', () => {
    const options: object = { dotfile: 'deny' };

    expect(() => bun.useStaticAssets(folder, options)).toThrow(InvalidSendFileError);
  });
});
