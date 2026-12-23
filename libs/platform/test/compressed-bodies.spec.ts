import { constants } from 'node:buffer';
import { brotliCompressSync, deflateSync, gunzip, gzipSync, zstdCompressSync } from 'node:zlib';

import type { INestApplication, RawBodyRequest } from '@nestjs/common';
import { Body, Controller, HttpStatus, Module, Post, Req } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { NodeAdapter } from '@nestjs/platform-node';

import { BodyInflater } from '../src/body-parser/body-inflater.ts';
import { InvalidAdapterOptionError } from '../src/errors/invalid-adapter-option.error.ts';
import type { BunHttpRequest, NestBunApplication } from '../src/index.ts';
import { BunAdapter } from '../src/index.ts';

@Controller()
class EchoController {
  @Post('echo')
  public echo(@Body() body: unknown): object {
    return { body };
  }

  @Post('raw')
  public raw(@Req() request: RawBodyRequest<BunHttpRequest>): string {
    return String(request.rawBody);
  }
}

@Module({ controllers: [EchoController] })
class EchoModule {}

interface Answer {
  status: number;
  text: string;
}

const text = JSON.stringify({ name: 'Tom', tags: ['a', 'b'] });
const megabyte = 2 ** 20;

// As long as the default limit; stored without packing, it only grows
const noise = Buffer.alloc(100 * 1024, ' ');

noise.write('[1]');

const start = async (server: INestApplication): Promise<void> => {
  await server.listen(0, '127.0.0.1');
};

const post = async (
  server: INestApplication,
  body: Uint8Array | ReadableStream,
  encoding: string,
  path = '/echo',
): Promise<Answer> => {
  const response = await fetch(`${await server.getUrl()}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'content-encoding': encoding },
    body,
  });

  return { status: response.status, text: await response.text() };
};

const created: number = HttpStatus.CREATED;

// The texts of errors are our own
const show = ({ status, text: answer }: Answer): string =>
  status === created ? answer : String(status);

describe('Compressed bodies', () => {
  let app: NestBunApplication;
  let node: NestNodeApplication;

  beforeEach(async () => {
    app = await NestFactory.create<NestBunApplication>(EchoModule, new BunAdapter(), {
      logger: false,
      abortOnError: false,
      rawBody: true,
    });

    node = await NestFactory.create<NestNodeApplication>(EchoModule, new NodeAdapter(), {
      logger: false,
      rawBody: true,
    });
  });

  afterEach(async () => {
    await app.close();
    await node.close();
  });

  it.each<[string, string, Uint8Array]>([
    ['gzip', 'gzip', gzipSync(text)],
    ['gzip in capitals', 'GZIP', gzipSync(text)],
    ['x-gzip', 'x-gzip', gzipSync(text)],
    ['two gzip members', 'gzip', Buffer.concat([gzipSync('{"a":'), gzipSync('1}')])],
    ['deflate', 'deflate', deflateSync(text)],
    ['br', 'br', brotliCompressSync(text)],
    ['identity', 'identity', Buffer.from(text)],
    ['an unknown format', 'compress', Buffer.from(text)],
    ['two formats at once', 'gzip, br', gzipSync(text)],
    ['bytes of another format', 'gzip', Buffer.from(text)],
    ['an empty body', 'gzip', new Uint8Array()],
    ['a cut body', 'gzip', gzipSync(text).subarray(0, 20)],
    ['compressed text that is no JSON', 'gzip', gzipSync('{"a"')],
    ['a body that grows past the limit', 'gzip', gzipSync(Buffer.alloc(200 * 1024, ' '))],
    ['a body larger than the limit only while compressed', 'gzip', gzipSync(noise, { level: 0 })],
    ['a body past the limit as it is sent', 'gzip', Buffer.alloc(200 * 1024)],
  ])('answers %s as NodeAdapter does', async (_kind, encoding, body) => {
    // Given
    await start(app);
    await start(node);

    // When
    const actual = await post(app, body, encoding);
    const expected = await post(node, body, encoding);

    // Then
    expect(show(actual)).toBe(show(expected));
  });

  // Nest's Node adapter answers 415 to it
  describe('in zstd', () => {
    // One stored block; a compressor would ask for no more than the text needs
    const askFor = (windowLog: number): Buffer => {
      const [magic, noSize, lastStored] = [[0x28, 0xb5, 0x2f, 0xfd], 0, 1];
      const window = (windowLog - 10) << 3;
      const block = (text.length << 3) | lastStored;

      return Buffer.concat([
        Buffer.from([...magic, noSize, window, block & 0xff, block >> 8, 0]),
        Buffer.from(text),
      ]);
    };

    it.each<[string, Uint8Array, number]>([
      ['a body', zstdCompressSync(text), HttpStatus.CREATED],
      [
        'two frames',
        Buffer.concat([zstdCompressSync(text.slice(0, 9)), zstdCompressSync(text.slice(9))]),
        HttpStatus.CREATED,
      ],
      [
        'a frame with a damaged one after it',
        Buffer.concat([zstdCompressSync(text), Buffer.from('no zstd frame')]),
        HttpStatus.BAD_REQUEST,
      ],
      ['the largest window of HTTP', askFor(23), HttpStatus.CREATED],
      ['a larger window', askFor(24), HttpStatus.BAD_REQUEST],
      ['bytes of another format', gzipSync(text), HttpStatus.BAD_REQUEST],
      ['a cut body', zstdCompressSync(text).subarray(0, 20), HttpStatus.BAD_REQUEST],
      ['an empty body', new Uint8Array(), HttpStatus.BAD_REQUEST],
      [
        'a body that grows past the limit',
        zstdCompressSync(Buffer.alloc(200 * 1024, ' ')),
        HttpStatus.PAYLOAD_TOO_LARGE,
      ],
    ])('answers %s', async (_kind, body, status) => {
      // Given
      await start(app);

      // When
      const answer = await post(app, body, 'zstd');

      // Then
      expect(answer.status).toBe(status);
      expect(answer.text === `{"body":${text}}`).toBe(status === created);
    });
  });

  it('gives rawBody the bytes that came out', async () => {
    // Given
    await start(app);

    // When
    const answer = await post(app, gzipSync(text), 'gzip', '/raw');

    // Then
    expect(answer.text).toBe(text);
  });

  it('reads a compressed body sent in chunks', async () => {
    // Given
    await start(app);

    const body = new Response(gzipSync(text)).body ?? new ReadableStream();

    // When
    const answer = await post(app, body, 'gzip');

    // Then
    expect(JSON.parse(answer.text)).toEqual({ body: JSON.parse(text) });
  });

  it('refuses compressed bodies with inflate: false', async () => {
    // Given
    app.useBodyParser('json', { inflate: false });
    await start(app);

    // When
    const answer = await post(app, gzipSync(text), 'gzip');

    // Then
    expect(answer.status).toBe(HttpStatus.UNSUPPORTED_MEDIA_TYPE);
  });

  it('refuses an inflate option that is no boolean', () => {
    // @ts-expect-error -- as from a configuration without types
    expect(() => app.useBodyParser('json', { inflate: 'false' })).toThrow(
      InvalidAdapterOptionError,
    );
  });

  it('takes a large body with limit: Infinity', async () => {
    // Given
    app.useBodyParser('json', { limit: Infinity });
    await start(app);

    // When
    const answer = await post(app, gzipSync(JSON.stringify(['x'.repeat(megabyte)])), 'gzip');

    // Then
    expect(answer.status).toBe(HttpStatus.CREATED);
    expect(answer.text.length).toBeGreaterThan(megabyte);
  });

  it.each([
    ['gzip', gzipSync],
    ['zstd', zstdCompressSync],
  ])(
    'refuses many bombs of %s at once without unpacking them, and goes on',
    async (encoding, compress) => {
      // Given: small enough as they are sent, but 10 GB together
      app.useBodyParser('json', { limit: '1mb' });
      await start(app);

      const bomb = compress(Buffer.alloc(256 * megabyte));

      Bun.gc(true);

      const before = process.memoryUsage.rss();

      // When
      const answers = await Promise.all(
        Array.from({ length: 40 }, () => post(app, bomb, encoding)),
      );

      const grown = process.memoryUsage.rss() - before;
      const after = await post(app, compress(text), encoding);

      // Then
      expect(bomb.length).toBeLessThan(megabyte);

      expect(new Set(answers.map(({ status }) => status))).toEqual(
        new Set([HttpStatus.PAYLOAD_TOO_LARGE]),
      );

      expect(grown).toBeLessThan(300 * megabyte);
      expect(after.status).toBe(HttpStatus.CREATED);
    },
  );

  it('gives each of many requests its own body', async () => {
    // Given
    await start(app);

    // When
    const answers = await Promise.all(
      Array.from({ length: 200 }, (_item, id) =>
        post(app, gzipSync(JSON.stringify({ id })), 'gzip'),
      ),
    );

    // Then
    expect(answers.map((answer) => JSON.parse(answer.text))).toEqual(
      Array.from({ length: 200 }, (_item, id) => ({ body: { id } })),
    );
  });

  it('gives nothing past a limit of 0', async () => {
    // Given
    const body = Promise.resolve(gzipSync('x'));

    // When / Then
    await expect(BodyInflater.inflate(body, gunzip, 0)).rejects.toHaveProperty('statusCode', 413);
  });

  it.each([
    [100, 100],
    [0, 1],
    [Infinity, constants.MAX_LENGTH],
  ])('tells zlib to stop at the limit %p', async (limit, expected) => {
    // Given
    const seen: number[] = [];

    // When
    await BodyInflater.inflate(
      Promise.resolve(new Uint8Array(1)),
      (_bytes, { maxOutputLength }, callback) => {
        seen.push(maxOutputLength);
        callback(null, Buffer.alloc(0));
      },
      limit,
    );

    // Then
    expect(seen).toEqual([expected]);
  });

  it('decompresses four bodies at a time', async () => {
    // Given
    const pending: (() => void)[] = [];

    const decompress = (
      _bytes: Uint8Array,
      _options: object,
      callback: (error: null, result: Buffer) => void,
    ): void => {
      pending.push(() => {
        callback(null, Buffer.from('x'));
      });
    };

    // When
    const all = Array.from({ length: 6 }, () =>
      BodyInflater.inflate(Promise.resolve(new Uint8Array(1)), decompress, 1),
    );

    await Bun.sleep(1);

    const first = pending.length;

    pending.shift()?.();
    await Bun.sleep(1);

    const next = pending.length;

    while (pending.length > 0) {
      pending.shift()?.();
      // oxlint-disable-next-line no-await-in-loop -- each lets the next one in
      await Bun.sleep(1);
    }

    await Promise.all(all);

    // Then
    expect([first, next]).toEqual([4, 4]);
  });
});
