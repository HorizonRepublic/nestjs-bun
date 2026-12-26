import { AsyncLocalStorage } from 'node:async_hooks';
import { truncateSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, rm, symlink, unlink, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';

import { All, Catch, Controller, Get, Module, Req, Res } from '@nestjs/common';
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { InvalidSendFileError } from '../src/errors/invalid-send-file.error.ts';
import { BunAdapter } from '../src/index.ts';
import type {
  BunHttpRequest,
  BunHttpResponse,
  NestBunApplication,
  BunSendFileOptions,
} from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';
import type { NextFunction } from '../src/types/route.ts';

const modified = new Date('2026-01-02T03:04:05.000Z');
const lastModified = 'Fri, 02 Jan 2026 03:04:05 GMT';
const etag = `W/"a-${modified.getTime().toString(16)}"`;

type Handler = (response: BunHttpResponse, root: string) => unknown;

describe('response.sendFile() on BunAdapter', () => {
  let app: NestBunApplication;
  let folder: string;
  let root: string;
  let handle: Handler;

  @Controller()
  class FilesController {
    @Get('text')
    public readText(): string {
      return 'alive';
    }

    @All('file')
    public send(@Req() _request: BunHttpRequest, @Res() response: BunHttpResponse): unknown {
      return handle(response, root);
    }
  }

  @Module({ controllers: [FilesController] })
  class FilesModule {}

  const ask = async (init?: RequestInit): Promise<Response> =>
    fetch(`${await app.getUrl()}/file`, init);

  const askForStatus = async (status: number): Promise<Response> =>
    fetch(`${await app.getUrl()}/file?status=${status}`, { headers: { 'if-none-match': etag } });

  const askWith = (headers: Record<string, string>, method = 'GET'): Promise<Response> =>
    ask({ method, headers });

  const sendDigits =
    (options?: BunSendFileOptions): Handler =>
    (response) => {
      response.sendFile('digits.txt', { root, ...options });
    };

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'send-file-'));
    root = join(folder, 'public');
    await mkdir(join(root, 'docs', '.private'), { recursive: true });

    await Promise.all([
      Bun.write(join(folder, 'secret.txt'), 'secret'),
      Bun.write(join(root, 'digits.txt'), '0123456789'),
      Bun.write(join(root, 'page.html'), '<p>page</p>'),
      Bun.write(join(root, 'empty.txt'), ''),
      Bun.write(join(root, '.env'), 'secret'),
      Bun.write(join(root, 'docs', 'index.html'), 'the index'),
      Bun.write(join(root, 'docs', '.private', 'key.txt'), 'secret'),
    ]);

    await utimes(join(root, 'digits.txt'), modified, modified);
  });

  afterAll(async () => {
    await rm(folder, { recursive: true });
  });

  beforeEach(async () => {
    app = await NestFactory.create<NestBunApplication>(FilesModule, new BunAdapter(), {
      logger: false,
    });
  });

  afterEach(async () => {
    await app.close();
  });

  const start = async (handler: Handler): Promise<void> => {
    handle = handler;
    await app.listen(0, Loopback.host);
  };

  it('sends a file with its type, length and version', async () => {
    // Given
    await start((response, home) => {
      response.sendFile(join(home, 'digits.txt'));
    });

    // When
    const response = await ask();

    // Then
    expect([response.status, await response.text()]).toEqual([200, '0123456789']);

    expect(Object.fromEntries(response.headers)).toMatchObject({
      'content-type': 'text/plain; charset=utf-8',
      'content-length': '10',
      'accept-ranges': 'bytes',
      'cache-control': 'public, max-age=0',
      'last-modified': lastModified,
      etag,
    });
  });

  it('takes null for an option that is not set', async () => {
    // Given
    const unset = { root: null, start: null, end: null, maxAge: null };

    await start((response, home) => {
      Reflect.apply(response.sendFile.bind(response), undefined, [join(home, 'digits.txt'), unset]);
    });

    // When
    const response = await ask();

    // Then
    expect([response.status, await response.text()]).toEqual([200, '0123456789']);
  });

  it('tells about it on HEAD', async () => {
    // Given
    await start(sendDigits());

    // When
    const response = await ask({ method: 'HEAD' });

    // Then
    expect(response.headers.get('content-length')).toBe('10');
    expect(await response.text()).toBe('');
  });

  it('keeps the status and headers of the handler, but for those of the options', async () => {
    // Given
    await start((response) => {
      response.status(404).setHeader('ETag', '"mine"').setHeader('X-Kind', 'given');

      response.sendFile('page.html', {
        root,
        headers: { 'x-kind': 'option', 'Cache-Control': 'no-store' },
      });
    });

    // When
    const { status, headers } = await ask();

    // Then
    expect(status).toBe(404);

    expect(Object.fromEntries(headers)).toMatchObject({
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-kind': 'option',
      etag: '"mine"',
    });
  });

  it.each<[BunSendFileOptions, string | null]>([
    [{ maxAge: 5999 }, 'public, max-age=5'],
    [{ maxAge: '1d', immutable: true }, 'public, max-age=86400, immutable'],
    [{ maxAge: Infinity }, 'public, max-age=31536000'],
    [{ maxAge: -1 }, 'public, max-age=0'],
    [{ maxAge: '' }, 'public, max-age=0'],
    [{ maxAge: '1500' }, 'public, max-age=1'],
    [{ maxAge: '1500 msecs' }, 'public, max-age=1'],
    [{ maxAge: '3000 milliseconds' }, 'public, max-age=3'],
    [{ maxAge: '2 mins' }, 'public, max-age=120'],
    [{ maxAge: '.5h' }, 'public, max-age=1800'],
    [{ maxAge: '2 hrs' }, 'public, max-age=7200'],
    [{ maxAge: '7 days' }, 'public, max-age=604800'],
    [{ maxAge: '1D' }, 'public, max-age=86400'],
    [{ maxAge: '1yr' }, 'public, max-age=31536000'],
    [{ cacheControl: false, maxAge: 5000 }, null],
  ])('with %p sends the Cache-Control %p', async (options, expected) => {
    // Given
    await start(sendDigits(options));

    // Then
    expect((await ask()).headers.get('cache-control')).toBe(expected);
  });

  it('leaves out what the options turn off', async () => {
    // Given
    await start(sendDigits({ etag: false, lastModified: false, acceptRanges: false }));

    // When
    const response = await askWith({ range: 'bytes=0-1', 'if-unmodified-since': lastModified });

    // Then
    expect([response.status, await response.text()]).toEqual([200, '0123456789']);
    expect(response.headers.get('etag')).toBeNull();
    expect(response.headers.get('last-modified')).toBeNull();
    expect(response.headers.get('accept-ranges')).toBeNull();
  });

  it.each<[Record<string, string>, number, string]>([
    [{ 'if-none-match': etag }, 304, ''],
    [{ 'if-none-match': `"x", ${etag.slice(2)}` }, 304, ''],
    [{ 'if-none-match': '*' }, 304, ''],
    [{ 'if-none-match': '"x"', 'if-modified-since': lastModified }, 200, '0123456789'],
    [{ 'if-none-match': etag, 'cache-control': 'no-cache' }, 200, '0123456789'],
    [{ 'if-modified-since': lastModified }, 304, ''],
    [{ 'if-modified-since': 'Fri, 02 Jan 2026 03:04:04 GMT' }, 200, '0123456789'],
    [{ 'if-match': etag }, 200, '0123456789'],
    [{ 'if-unmodified-since': lastModified }, 200, '0123456789'],
    [{ 'if-unmodified-since': 'garbage' }, 200, '0123456789'],
  ])('answers the conditions %p with %d', async (headers, status, body) => {
    // Given
    await start(sendDigits());

    // When
    const response = await askWith(headers);

    // Then
    expect([response.status, await response.text()]).toEqual([status, body]);
    expect(response.headers.get('etag')).toBe(etag);
  });

  it('sends an error page whole, also to who has it, and a 304 without what describes it', async () => {
    // Given
    await start((response) => {
      const { status } = response.req.query;

      response.setHeader('Content-Language', 'uk');
      response.status(Number(status)).sendFile('digits.txt', { root });
    });

    // When
    const [page, fresh] = [await askForStatus(404), await askForStatus(200)];

    // Then
    expect([page.status, await page.text()]).toEqual([404, '0123456789']);
    expect([fresh.status, fresh.headers.get('content-language')]).toEqual([304, null]);
  });

  it.each([{ 'if-match': '"x"' }, { 'if-unmodified-since': 'Fri, 02 Jan 2026 03:04:04 GMT' }])(
    'refuses %p, without the headers of the file',
    async (headers) => {
      // Given
      await start(sendDigits({ maxAge: '1d' }));

      // When
      const response = await askWith(headers);

      // Then
      expect(await response.json()).toEqual({ statusCode: 412, message: 'Precondition Failed' });
      expect(response.headers.get('cache-control')).toBeNull();
      expect(response.headers.get('etag')).toBeNull();
    },
  );

  it.each<[Record<string, string>, string, string]>([
    [{ range: 'bytes=0-4' }, 'bytes 0-4/10', '01234'],
    [{ range: 'bytes=7-' }, 'bytes 7-9/10', '789'],
    [{ range: 'bytes=-3' }, 'bytes 7-9/10', '789'],
    [{ range: 'bytes=-50' }, 'bytes 0-9/10', '0123456789'],
    [{ range: 'bytes=8-99' }, 'bytes 8-9/10', '89'],
    [{ range: 'bytes=4-5, 0-1,2-3' }, 'bytes 0-5/10', '012345'],
    [{ range: 'bytes=1-5,2-3,20-' }, 'bytes 1-5/10', '12345'],
    [{ range: 'bytes=0-0', 'if-range': etag }, 'bytes 0-0/10', '0'],
    [{ range: 'bytes=0-0', 'if-range': lastModified }, 'bytes 0-0/10', '0'],
  ])('sends the part %p', async (headers, contentRange, body) => {
    // Given
    await start(sendDigits());

    // When
    const response = await askWith(headers);

    // Then
    expect([response.status, await response.text()]).toEqual([206, body]);
    expect(response.headers.get('content-range')).toBe(contentRange);
    expect(response.headers.get('content-length')).toBe(String(body.length));
  });

  it.each([
    { range: 'bytes=0-1,4-5' },
    { range: 'bytes=0-1,x' },
    { range: 'lines=0-1' },
    { range: 'bytes=0-1', 'if-range': '"x"' },
    { range: 'bytes=0-1', 'if-range': 'Fri, 02 Jan 2026 03:04:04 GMT' },
  ])('sends the whole file for %p', async (headers) => {
    // Given
    await start(sendDigits());

    // When
    const response = await askWith(headers);

    // Then
    expect([response.status, await response.text()]).toEqual([200, '0123456789']);
  });

  it.each(['bytes=10-', 'bytes=-0', 'bytes=5-2', 'bytes=10-11,5-2'])(
    'has no part "%s"',
    async (range) => {
      // Given
      await start(sendDigits());

      // When
      const response = await askWith({ range });

      // Then
      expect(await response.json()).toEqual({ statusCode: 416, message: 'Range Not Satisfiable' });
      expect(response.headers.get('content-range')).toBe('bytes */10');
    },
  );

  it.each([
    [
      'taken the range away',
      (headers: BunHttpRequest['headers']): void => {
        delete headers['range'];
      },
    ],
    [
      'made it unreadable',
      (headers: BunHttpRequest['headers']): void => {
        headers['range'] = 'none';
      },
    ],
  ])('sends the whole file when middleware has %s', async (_what, change) => {
    // Given
    await start((response) => {
      change(response.req.headers);
      response.sendFile('digits.txt', { root });
    });

    // When
    const response = await askWith({ range: 'bytes=0-0' });

    // Then
    expect([response.status, await response.text()]).toEqual([200, '0123456789']);
    expect(response.headers.get('content-range')).toBeNull();
  });

  it.each<[BunSendFileOptions, Record<string, string>, number, string, string | null]>([
    [{ start: 2, end: 6 }, {}, 200, '23456', null],
    [{ start: 7 }, {}, 200, '789', null],
    [{ end: 0 }, {}, 200, '0', null],
    [{ start: 8, end: 99 }, {}, 200, '89', null],
    [{ start: 10 }, {}, 200, '', null],
    [{ start: 2, end: 6 }, { range: 'bytes=1-2' }, 206, '34', 'bytes 1-2/5'],
    [{ start: 2, end: 6 }, { range: 'bytes=-1' }, 206, '6', 'bytes 4-4/5'],
    [{ start: 2, end: 6 }, { range: 'bytes=0-9' }, 206, '23456', 'bytes 0-4/5'],
    [{ start: 2, end: 6 }, { range: 'bytes=0-0,3-3' }, 200, '23456', null],
    [{ start: 2, end: 6 }, { range: 'bytes=0-0', 'if-range': '"x"' }, 200, '23456', null],
    [{ start: 2, end: 6, acceptRanges: false }, { range: 'bytes=0-0' }, 200, '23456', null],
  ])('sends of %p for %p', async (options, headers, status, body, contentRange) => {
    // Given
    await start(sendDigits(options));

    // When
    const response = await askWith(headers);

    // Then
    expect([response.status, await response.text()]).toEqual([status, body]);
    expect(response.headers.get('content-range')).toBe(contentRange);
  });

  it('counts the ranges a part does not have by its own size', async () => {
    // Given
    await start(sendDigits({ start: 2, end: 6 }));

    // When
    const { status, headers } = await askWith({ range: 'bytes=5-' });

    // Then
    expect([status, headers.get('content-range')]).toEqual([416, 'bytes */5']);
  });

  it.each<[string, BunSendFileOptions, number]>([
    ['page', { extensions: ['txt', 'html'] }, 200],
    ['page', { extensions: 'html' }, 200],
    ['page', { extensions: ['txt'] }, 404],
    ['page', { extensions: false }, 404],
    ['page.txt', { extensions: ['html'] }, 404],
    ['../secret', { extensions: ['txt'] }, 403],
    ['page/', { extensions: ['html'], index: false }, 404],
  ])('looks for "%s" with %p', async (path, options, status) => {
    // Given
    await start((response) => {
      response.sendFile(path, { root, ...options });
    });

    // When
    const response = await ask();

    // Then
    expect(response.status).toBe(status);
  });

  it.each<object>([
    { start: -1 },
    { start: 1.5 },
    { start: '1' },
    { end: Number.NaN },
    { start: 5, end: 4 },
    { extensions: null },
    { extensions: [1] },
  ])('refuses %p', async (options) => {
    // Given
    let failure: unknown;

    await start((response) => {
      try {
        response.sendFile('digits.txt', { root, ...options });
      } catch (error) {
        failure = error;
        response.end();
      }
    });

    // When
    await ask();

    // Then
    expect(failure).toBeInstanceOf(InvalidSendFileError);
  });

  it('looks at no condition or range of a POST', async () => {
    // Given
    await start(sendDigits());

    // When
    const response = await askWith({ 'if-none-match': '*', range: 'bytes=0-1' }, 'POST');

    // Then
    expect([response.status, await response.text()]).toEqual([200, '0123456789']);
  });

  it.each([
    ['docs/', {}, 'the index'],
    ['docs/', { index: ['none.html', 'index.html'] }, 'the index'],
    ['docs/../digits.txt', {}, '0123456789'],
    ['/digits.txt', {}, '0123456789'],
    ['empty.txt', {}, ''],
    ['.env', { dotfiles: 'allow' as const }, 'secret'],
  ])('finds "%s" with %p', async (path, options, body) => {
    // Given
    await start((response) => {
      response.sendFile(path, { root, ...options });
    });

    // When
    const response = await ask();

    // Then
    expect([response.status, await response.text()]).toEqual([200, body]);
  });

  it.each<[string, BunSendFileOptions, number]>([
    ['../secret.txt', {}, 403],
    ['docs/../../secret.txt', {}, 403],
    ['/../secret.txt', {}, 403],
    ['..', {}, 403],
    ['..\\secret.txt', {}, 403],
    ['digits.txt\0.png', {}, 400],
    ['%2e%2e/secret.txt', {}, 404],
    ['.env', {}, 404],
    ['.env', { dotfiles: 'deny' }, 403],
    ['docs/.private/key.txt', {}, 404],
    ['missing.txt', {}, 404],
    ['digits.txt/', {}, 404],
    ['digits.txt/more', {}, 404],
    ['x'.repeat(300), {}, 404],
    ['docs/', { index: 'none.html' }, 404],
    ['docs/', { index: '../../secret.txt' }, 403],
    ['docs/', { index: '.private/key.txt' }, 404],
  ])('answers "%s" with %p by an exception filter', async (path, options, status) => {
    // Given
    await start((response) => {
      response.sendFile(path, { root, ...options });
    });

    // When
    const response = await ask();
    const body = await response.text();

    // Then
    expect(response.status).toBe(status);
    expect(JSON.parse(body)).toMatchObject({ statusCode: status });
    expect(body).not.toContain(folder);
  });

  it('lets no ".." out of a folder without a root', async () => {
    // Given
    await start((response, home) => {
      response.sendFile(`${home}/../secret.txt`);
    });

    // Then
    expect((await ask()).status).toBe(403);
  });

  it('sends no pipe, which may never end', async () => {
    // Given
    await Bun.$`mkfifo ${join(root, 'pipe')}`;

    await start((response) => {
      response.sendFile('pipe', { root });
    });

    // Then
    expect((await ask()).status).toBe(404);
  });

  it('rounds the time of the ETag as Node does, for servers side by side', async () => {
    // Given
    const path = join(root, 'precise.txt');
    const milliseconds = 1_767_323_045_001;

    await Bun.write(path, '1');
    await utimes(path, 0, (milliseconds - 0.3) / 1000);

    await start((response) => {
      response.sendFile(path);
    });

    // Then
    expect((await ask()).headers.get('etag')).toBe(`W/"1-${milliseconds.toString(16)}"`);
  });

  it.each(['GET', 'HEAD'])('corrects a length of the handler for %s', async (method) => {
    // Given
    await start((response) => {
      response.setHeader('Content-Length', 3);
      response.sendFile('digits.txt', { root });
    });

    // Then
    expect((await ask({ method })).headers.get('content-length')).toBe('10');
  });

  it('takes its headers back when it cannot send the file after all', async () => {
    // Given
    await start((response) => {
      response.status(999).setHeader('X-Kind', 'given');

      response.sendFile('digits.txt', {
        root,
        maxAge: '1d',
        headers: { 'x-kind': 'option', 'x-more': '1' },
      });
    });

    // When
    const { status, headers } = await ask();

    // Then
    expect(status).toBe(500);
    expect(headers.get('x-kind')).toBe('given');

    const names = ['x-more', 'cache-control', 'etag', 'last-modified'];

    expect(names.filter((name) => headers.has(name))).toEqual([]);
  });

  it.each([
    { 'bad\nname': 'x' },
    { 'x-bad': 'a\nb' },
    { 'x-bad': ['a', 'b\nc'] },
    { 'x-bad': 'a\n' },
    { 'x-bad': 'a\u007F' },
    Object({ 'x-bad': undefined }),
  ])('throws to the handler for the headers %p, and sets none', async (headers) => {
    // Given
    await start((response) => {
      try {
        response.sendFile('digits.txt', { root, headers: { 'x-good': '1', ...headers } });
      } catch (error) {
        response.send(error instanceof TypeError ? 'caught' : 'other');
      }
    });

    // When
    const response = await ask();

    // Then
    expect(await response.text()).toBe('caught');
    expect(response.headers.get('x-good')).toBeNull();
  });

  it('answers a directory like a path no route takes', async () => {
    // Given
    await start((response) => {
      response.sendFile('docs', { root });
    });

    // Then
    expect(await (await ask()).json()).toMatchObject({ message: 'Cannot GET /file' });
  });

  it('follows a link, as whoever can place it can place a file as well', async () => {
    // Given
    const link = join(root, 'link.txt');

    await symlink(join(folder, 'secret.txt'), link);

    await start((response) => {
      response.sendFile('link.txt', { root });
    });

    // Then
    expect(await (await ask()).text()).toBe('secret');
    await unlink(link);
  });

  it('answers 500 for a file it may not read, before anything is sent', async () => {
    // Given
    const locked = join(root, 'locked.txt');

    await Bun.write(locked, 'secret');
    await chmod(locked, 0);

    await start((response) => {
      response.sendFile('locked.txt', { root });
    });

    // When
    const body = await (await ask()).text();

    // Then: root may read everything
    const refusal = '{"statusCode":500,"message":"Internal Server Error"}';

    expect(body).toBe(process.getuid?.() === 0 ? 'secret' : refusal);
    await unlink(locked);
  });

  it.each<[string, Handler]>([
    [
      'a relative path without a root',
      (response): void => {
        response.sendFile('digits.txt');
      },
    ],
    [
      'no path',
      (response): void => {
        response.sendFile('');
      },
    ],
    [
      'an unknown option',
      (response, home): void => {
        const options: object = { roots: home };

        response.sendFile('/digits.txt', options);
      },
    ],
    [
      'a wrong maxAge',
      (response, home): void => {
        response.sendFile(home, { maxAge: 'soon' });
      },
    ],
    [
      'a maxAge of very many digits, at once',
      (response, home): void => {
        // Read in more than one way, this would take minutes
        response.sendFile(home, { maxAge: `${'1'.repeat(200_000)}x` });
      },
    ],
    [
      'a maxAge that is no number',
      (response, home): void => {
        response.sendFile(home, { maxAge: Number.NaN });
      },
    ],
    [
      'a wrong rule for dotfiles',
      (response, home): void => {
        response.sendFile(home, Object.assign({}, { dotfiles: 'yes' }) as object);
      },
    ],
  ])('throws to the handler for %s', async (_name, handler) => {
    // Given
    const thrown: unknown[] = [];

    await start((response, home) => {
      try {
        handler(response, home);
      } catch (error) {
        thrown.push(error);
        response.end('caught');
      }
    });

    // Then
    expect(await (await ask()).text()).toBe('caught');
    expect(thrown).toMatchObject([{ name: 'InvalidSendFileError' }]);
  });

  describe('with a callback', () => {
    it('calls it once the file is handed over, so it may delete it', async () => {
      // Given
      const calls: unknown[][] = [];

      await start(async (response, home) => {
        const path = join(home, 'once.txt');

        await Bun.write(path, 'only once');

        response.sendFile(path, async (...args) => {
          calls.push(args);
          await unlink(path);
        });
      });

      // When
      const body = await (await ask()).text();

      await Bun.sleep(5);

      // Then
      expect(body).toBe('only once');
      expect(calls).toEqual([[]]);
    });

    it('tells it that something else has answered', async () => {
      // Given
      const calls: unknown[] = [];

      await start((response) => {
        response.sendFile('digits.txt', { root }, (error) => {
          calls.push(error);
        });

        response.send('other');
      });

      // When
      const body = await (await ask()).text();

      await Bun.sleep(5);

      // Then
      expect(body).toBe('other');
      expect(calls).toMatchObject([{ name: 'ResponseAlreadySentError' }]);
    });

    it('leaves the answer to it when there is no file', async () => {
      // Given
      const errors: unknown[] = [];

      await start((response) => {
        response.sendFile('missing.txt', { root }, (error) => {
          errors.push(error);
          response.status(410).send('gone');
        });
      });

      // When
      const response = await ask();

      // Then
      expect([response.status, await response.text()]).toEqual([410, 'gone']);
      expect(errors).toMatchObject([{ status: 404, statusCode: 404, code: 'ENOENT' }]);
    });

    it.each<[string, () => unknown]>([
      [
        'throws',
        (): never => {
          throw new RangeError('no');
        },
      ],
      ['rejects', (): Promise<never> => Promise.reject(new RangeError('no'))],
    ])('brings what it %s to the exception filters', async (_name, fail) => {
      // Given
      await start((response) => {
        response.sendFile('missing.txt', { root }, fail);
      });

      // Then
      expect(await (await ask()).json()).toEqual({
        statusCode: 500,
        message: 'Internal server error',
      });
    });

    it.each([false, true])('tells it that the client has left, before: %p', async (isBefore) => {
      // Given
      const told = Promise.withResolvers<unknown>();
      const client = new AbortController();

      await start(async (response) => {
        const hasLeft = new Promise((resolve) => {
          if (isBefore) response.once('close', resolve);
          else setTimeout(resolve, 5);
        });

        client.abort();
        await hasLeft;
        response.sendFile('digits.txt', { root }, told.resolve);
      });

      // When
      await expect(ask({ signal: client.signal })).rejects.toMatchObject({ name: 'AbortError' });

      // Then
      expect(await told.promise).toMatchObject({ code: 'ECONNABORTED' });
    });
  });

  it('calls back in the context of its call when the answer is cut from another', async () => {
    // Given
    const context = new AsyncLocalStorage<string>();
    const told = Promise.withResolvers<unknown>();

    await start((response) => {
      context.run('the request', () => {
        response.sendFile('digits.txt', { root }, (error) => {
          told.resolve([error?.message, context.getStore()]);
        });
      });

      // Before the file is found
      response.destroy();
    });

    // When
    await Promise.allSettled([ask()]);

    // Then
    expect(await told.promise).toEqual(['Request aborted', 'the request']);
  });

  it('does not ask a filter for ever whose own file is missing', async () => {
    // Given
    let calls = 0;

    @Catch()
    class PageFilter implements ExceptionFilter {
      public catch(_error: unknown, host: ArgumentsHost): void {
        calls += 1;
        host.switchToHttp().getResponse<BunHttpResponse>().sendFile('404.html', { root });
      }
    }

    app.useGlobalFilters(new PageFilter());
    await start(sendDigits({ index: false, root: join(root, 'none') }));

    // When
    const response = await ask();

    // Then
    expect([response.status, await response.text()]).toEqual([404, 'Not Found']);
    expect(calls).toBe(1);
  });

  it('refuses to follow an answer that is out', async () => {
    // Given
    const errors: unknown[] = [];

    await start((response) => {
      response.send('first');

      response.sendFile('digits.txt', { root }, (error) => {
        errors.push(error);
      });
    });

    // Then
    expect(await (await ask()).text()).toBe('first');
    await Bun.sleep(5);
    expect(errors).toMatchObject([{ name: 'ResponseAlreadySentError' }]);
  });

  it('cuts the answer to such middleware when the file has become shorter', async () => {
    // Given
    const path = join(root, 'shrinking.txt');

    await Bun.write(path, 'all of it');

    app.use((_request: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
      const write = response.write.bind(response);
      const setHeader = response.setHeader.bind(response);

      response.write = (part: Uint8Array): boolean => write(part);

      // The last thing before the file is opened
      response.setHeader = (name, value): BunHttpResponse => {
        if (name === 'content-length') truncateSync(path, 3);

        return setHeader(name, value);
      };

      next();
    });

    await start((response) => {
      response.sendFile(path);
    });

    // Then
    await expect(ask().then((response) => response.text())).rejects.toThrow('socket connection');
  });

  it('stops reading for such middleware when the client leaves', async () => {
    // Given
    const client = new AbortController();
    const source = Promise.withResolvers<Readable>();

    app.use((_request: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
      const write = response.write.bind(response);

      // It never asks for more
      response.write = (part: Uint8Array): boolean => {
        write(part);

        return false;
      };

      response.once('pipe', source.resolve);
      next();
    });

    await Bun.write(join(root, 'large.bin'), Buffer.alloc(2 ** 20));

    await start((response) => {
      response.sendFile('large.bin', { root });
    });

    // When
    await ask({ signal: client.signal });

    const readable = await source.promise;

    client.abort();
    await new Promise((resolve) => readable.once('close', resolve));

    // Then
    expect(readable.destroyed).toBe(true);
  });

  it.each([
    [{}, 200, '10', '0123456789'],
    [{ range: 'bytes=2-4' }, 206, '3', '234'],
  ])(
    'shows the parts to middleware that replaced write(), for %p',
    async (headers, ...expected) => {
      // Given
      const parts: string[] = [];

      app.use((_request: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
        const write = response.write.bind(response);

        response.write = (part: Uint8Array): boolean => {
          parts.push(
            `${String(response.getHeader('content-length'))}:${Buffer.from(part).toString()}`,
          );

          return write(part);
        };

        next();
      });

      await start(sendDigits());

      // When
      const response = await askWith(headers);
      const [status, length, body] = expected;

      // Then
      expect([response.status, await response.text()]).toEqual([status, body]);
      expect(parts).toEqual([`${length}:${body}`]);
    },
  );
});
