import { inspect } from 'node:util';
import { gzipSync } from 'node:zlib';

import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { NodeAdapter } from '@nestjs/platform-node';

import { BunAdapter } from '../src/index.ts';
import type { BunHttpRequest, BunHttpResponse, NestBunApplication } from '../src/index.ts';

@Module({})
class EmptyModule {}

const json = 'application/json';
const form = 'application/x-www-form-urlencoded';
const long = `"${'x'.repeat(30)}"`;

const members = ['body', 'limit', 'length', 'expected', 'received', 'charset', 'encoding'];

const cut = (text: string): ReadableStream<Uint8Array> =>
  new ReadableStream({
    start: (controller): void => {
      controller.enqueue(Buffer.from(text));
      controller.close();
    },
  });

const describeError = (error: Error & { type?: string; status?: number }): object => ({
  isSyntaxError: error instanceof SyntaxError,
  type: error.type,
  status: error.status,
  ...Object.fromEntries(
    members.filter((name) => name in error).map((name) => [name, Reflect.get(error, name)]),
  ),
});

// As error middleware for Express often begins
const completeStatus = (error: Error & { status?: number }): void => {
  const { status = 500 } = error;

  error.status = status;
};

describe.each(['BunAdapter', 'NodeAdapter'])('What error middleware on %s reads', (name) => {
  let app: NestBunApplication | NestNodeApplication;
  let errors: Error[];

  beforeEach(async () => {
    errors = [];

    app =
      name === 'BunAdapter'
        ? await NestFactory.create<NestBunApplication>(EmptyModule, new BunAdapter(), {
            logger: false,
          })
        : await NestFactory.create<NestNodeApplication>(EmptyModule, new NodeAdapter(), {
            logger: false,
          });

    app.useBodyParser('json', { limit: 20 });
    app.useBodyParser('urlencoded', { limit: 20 });

    app.use((error: Error, _request: BunHttpRequest, response: BunHttpResponse, _next: unknown) => {
      errors.push(error);
      response.end();
    });

    await app.listen(0, '127.0.0.1');
  });

  afterEach(async () => {
    await app.close();
  });

  const send = async (type: string, body: Bun.BodyInit, headers = {}): Promise<object> => {
    await fetch(await app.getUrl(), {
      method: 'POST',
      body,
      headers: { 'content-type': type, ...headers },
    });

    return errors.map(describeError);
  };

  it.each<[string, string, string]>([
    ['broken JSON', json, '{'],
    ['JSON that is no object', json, '1'],
    ['JSON with a forbidden key', json, '{"__proto__":1}'],
    ['a form with a forbidden key', form, '__proto__=1'],
  ])('is a SyntaxError with the body for %s', async (_what, type, body) => {
    expect(await send(type, body)).toEqual([
      { isSyntaxError: true, type: 'entity.parse.failed', status: 400, body },
    ]);
  });

  it.each<[string, () => Bun.BodyInit, object, object]>([
    ['with a length', (): string => long, {}, { length: 32, expected: 32 }],
    ['in chunks', (): Bun.BodyInit => cut(long), {}, { received: 32 }],
  ])(
    'has the limit and the size of a body that is too large, %s',
    async (_how, build, headers, size) => {
      expect(await send(json, build(), headers)).toEqual([
        { isSyntaxError: false, type: 'entity.too.large', status: 413, limit: 20, ...size },
      ]);
    },
  );

  it.each<[string, () => Bun.BodyInit]>([
    ['with a length', (): Uint8Array => Buffer.alloc(200_000)],
    ['in chunks', (): Bun.BodyInit => cut('x'.repeat(200_000))],
  ])(
    'names the limit that is set for a compressed body that is too large, %s',
    async (_how, build) => {
      // When
      const seen = await send(json, build(), { 'content-encoding': 'gzip' });

      // Then
      expect(seen).toMatchObject([{ type: 'entity.too.large', limit: 20 }]);
    },
  );

  it('has the text of a form as it came', async () => {
    // Given
    const type = `${form}; charset=iso-8859-1`;

    // When
    await send(type, '__proto__=%E9');

    // Then
    expect(errors.map((error) => Reflect.get(error, 'body'))).toEqual(['__proto__=%E9']);
  });

  it('lets middleware set the status', async () => {
    // When
    await send(json, '{');
    await send(json, long);
    for (const error of errors) completeStatus(error);

    // Then
    expect(errors).toMatchObject([{ status: 400 }, { status: 413 }]);
  });

  it('has the limit of a body that is too large once it is unpacked', async () => {
    // When
    const seen = await send(json, gzipSync(`"${'x'.repeat(300)}"`), { 'content-encoding': 'gzip' });

    // Then
    expect(seen).toMatchObject([{ type: 'entity.too.large', status: 413, limit: 20 }]);
  });

  it('names the charset or the encoding that nobody here can read', async () => {
    // When
    await send(`${json}; charset=latin9`, '{}');
    const seen = await send(json, '{}', { 'content-encoding': 'compress' });

    // Then
    expect(seen).toMatchObject([
      { type: 'charset.unsupported', status: 415, charset: 'latin9' },
      { type: 'encoding.unsupported', status: 415, encoding: 'compress' },
    ]);
  });
});

describe('An error of a body', () => {
  it('does not show the body to what logs it', async () => {
    // Given
    const app = await NestFactory.create<NestBunApplication>(EmptyModule, new BunAdapter(), {
      logger: false,
    });

    const seen: string[] = [];

    app.useBodyParser('json');

    app.use((error: Error, _request: BunHttpRequest, response: BunHttpResponse, _next: unknown) => {
      seen.push(Bun.inspect(error), inspect(error), JSON.stringify(error), String(error.stack));
      response.end();
    });

    await app.init();

    // When
    await app.inject({
      method: 'POST',
      url: '/',
      headers: { 'content-type': json },
      payload: '{"password":"secret"',
    });

    // Then
    expect(seen).toHaveLength(4);
    expect(seen.join()).not.toContain('secret');
    await app.close();
  });
});
