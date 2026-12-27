import { createHmac } from 'node:crypto';
import { gzipSync } from 'node:zlib';

import { Controller, Module, Post, Req, Res } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';
import type {
  BunHttpRequest,
  BunHttpResponse,
  NestBunApplication,
} from '@nestjs-bun/platform';

import { RunningApp } from '../../support/running-app.ts';
import { RunningExample } from '../../support/running-example.ts';
import { CatsController } from './cats.controller.ts';
import { ImportsController } from './imports.controller.ts';
import { leaveImportsUnread } from './unread-route.ts';

const json = 'application/json';
const form = 'application/x-www-form-urlencoded';
const large = JSON.stringify({ story: 'x'.repeat(200 * 1024) });

@Module({ controllers: [CatsController, ImportsController] })
class CatsModule {}

const send = (
  body: string | Uint8Array<ArrayBuffer>,
  type: string,
  headers: Record<string, string> = {},
): RequestInit => ({
  method: 'POST',
  body,
  headers: { 'Content-Type': type, ...headers },
});

const start = async (
  configure: (app: NestBunApplication) => void = () => undefined,
): Promise<RunningApp> => {
  const app = await NestFactory.create(CatsModule, new BunAdapter(), {
    logger: false,
  });

  configure(app);

  return RunningApp.start(app);
};

describe('HTTP / Body parsing, by default', () => {
  let app: RunningApp;

  beforeAll(async () => {
    app = await start();
  });

  afterAll(async () => {
    await app[Symbol.asyncDispose]();
  });

  it.each([
    ['JSON', '{"name":"Tom"}', json, { received: { name: 'Tom' } }],
    ['an empty JSON body', '', json, { received: {} }],
    [
      'a form, flat',
      'name=Tom&toy=ball&toy=mouse&owner[name]=Ann',
      form,
      { received: { name: 'Tom', toy: ['ball', 'mouse'], 'owner[name]': 'Ann' } },
    ],
    ['nothing of another type', 'Tom', 'text/plain', {}],
  ])('reads %s', async (_name, body, type, answer) => {
    expect(await (await app.fetch('/cats', send(body, type))).json()).toEqual(
      answer,
    );
  });

  it.each([
    [400, '{"name":', json, 'The body is not valid JSON'],
    [400, '"Tom"', json, 'The JSON body must be an object or an array'],
    [
      400,
      '{"__proto__":{}}',
      json,
      'Object contains forbidden prototype property',
    ],
    [400, '__proto__=1', form, 'Object contains forbidden prototype property'],
    [
      400,
      '['.repeat(5001) + ']'.repeat(5001),
      json,
      'The JSON is nested too deep',
    ],
    [413, large, json, 'request entity too large'],
    [413, 'a=1&'.repeat(1001), form, 'too many parameters'],
    [
      415,
      '{}',
      `${json}; charset=iso-8859-1`,
      'unsupported charset "ISO-8859-1"',
    ],
  ])('answers %i to a body it refuses', async (status, body, type, message) => {
    const response = await app.fetch('/cats', send(body, type));

    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ statusCode: status, message });
  });

  it('unpacks a compressed body, up to the limit', async () => {
    const packed = { 'Content-Encoding': 'gzip' };
    const small = await app.fetch(
      '/cats',
      send(gzipSync('{"name":"Tom"}'), json, packed),
    );

    expect(await small.json()).toEqual({ received: { name: 'Tom' } });
    expect(
      (await app.fetch('/cats', send(gzipSync(large), json, packed))).status,
    ).toBe(413);

    const unknown = await app.fetch(
      '/cats',
      send('{}', json, { 'Content-Encoding': 'lzma' }),
    );

    expect(unknown.status).toBe(415);
  });

  it('leaves a body that no parser takes to the handler', async () => {
    const response = await app.fetch(
      '/imports',
      send('x'.repeat(200 * 1024), 'text/csv'),
    );

    expect(await response.json()).toEqual({ size: 200 * 1024 });
  });
});

describe('HTTP / Body parsing, as set', () => {
  it('reads what main.ts has asked for', async () => {
    await using app = await RunningExample.start('http/body-parsing/main.ts', {
      WEBHOOK_SECRET: 'some secret',
    });

    const read = async (body: string, type: string): Promise<unknown> =>
      (await app.fetch('/cats', send(body, type))).json();

    expect((await app.fetch('/cats', send(large, json))).status).toBe(201);
    expect(await read('Tom', 'text/plain')).toEqual({ received: 'Tom' });
    expect(await read('Tom', 'image/png')).toMatchObject({
      received: { type: 'Buffer' },
    });

    expect(await read('owner[name]=Ann&__proto__[x]=1', form)).toEqual({
      received: { owner: { name: 'Ann' } },
    });
  });

  it('takes a webhook only with its signature', async () => {
    const body = '{ "cat": "Tom" }';
    const signature = createHmac('sha256', 'some secret')
      .update(body)
      .digest('hex');

    await using app = await RunningExample.start('http/body-parsing/main.ts', {
      WEBHOOK_SECRET: 'some secret',
    });

    const ask = async (type: string, headers = {}): Promise<number> =>
      (await app.fetch('/webhooks/adoptions', send(body, type, headers))).status;

    expect(await ask(json, { 'X-Signature': signature })).toBe(204);
    expect(await ask(json, { 'X-Signature': signature.replace(/^./, 'x') })).toBe(
      401,
    );
    expect(await ask(json)).toBe(401);
    expect(await ask('text/csv', { 'X-Signature': signature })).toBe(401);
  });

  it('leaves all bodies to the handlers with bodyParser: false', async () => {
    const nest = await NestFactory.create(CatsModule, new BunAdapter(), {
      logger: false,
      bodyParser: false,
    });

    await using app = await RunningApp.start(nest);

    const read = async (path: string): Promise<unknown> =>
      (await app.fetch(path, send('{"name":"Tom"}', json))).json();

    expect(await read('/cats')).toEqual({});
    expect(await read('/imports')).toEqual({ size: 14 });
  });

  it('leaves the bodies of one route to its handler', async () => {
    await using app = await start(leaveImportsUnread);

    const read = async (path: string): Promise<unknown> =>
      (await app.fetch(path, send('{"name":"Tom"}', json))).json();

    expect(await read('/cats')).toEqual({ received: { name: 'Tom' } });
    expect(await read('/imports')).toEqual({ size: 14 });
  });

  it('refuses compressed bodies without inflate', async () => {
    await using app = await start((created) => {
      created.useBodyParser('json', { inflate: false });
    });

    const packed = send(gzipSync('{}'), json, { 'Content-Encoding': 'gzip' });

    expect((await app.fetch('/cats', packed)).status).toBe(415);
  });

  it('answers 400 when the parser of a form throws a RangeError', async () => {
    await using app = await start((created) => {
      created.useBodyParser('urlencoded', {
        parser: () => {
          throw new RangeError('too deep');
        },
      });
    });

    expect((await app.fetch('/cats', send('a=1', form))).status).toBe(400);
  });

  it('refuses the option of Express for nested forms', async () => {
    await expect(
      NestFactory.create(CatsModule, new BunAdapter(), {
        logger: false,
        abortOnError: false,
      }).then((app) => app.useBodyParser('urlencoded', { extended: true })),
    ).rejects.toThrow('use the option "parser" for nested forms');
  });

  it('reads the forms of older sites', async () => {
    await using app = await start((created) => {
      created.useBodyParser('urlencoded', {
        defaultCharset: 'iso-8859-1',
        charsetSentinel: true,
        interpretNumericEntities: true,
      });
    });

    const read = async (body: string): Promise<unknown> =>
      (await app.fetch('/cats', send(body, form))).json();

    expect(await read('name=Zo%EB&mood=%26%239786%3B')).toEqual({
      received: { name: 'Zo\u00EB', mood: '\u263A' },
    });

    expect(await read('utf8=%E2%9C%93&name=Zo%C3%AB')).toEqual({
      received: { name: 'Zo\u00EB' },
    });
  });

  it('gives nothing of a body once the answer is out', async () => {
    const failed = Promise.withResolvers<unknown>();

    @Controller()
    class LateController {
      @Post()
      answer(@Req() request: BunHttpRequest, @Res() response: BunHttpResponse) {
        response.on('close', () => {
          Array.fromAsync(request)
            .then(() => {
              throw new TypeError('A body after the answer');
            })
            .catch(failed.resolve);
        });

        response.send('early');
      }
    }

    @Module({ controllers: [LateController] })
    class LateModule {}

    await using app = await RunningApp.start(
      await NestFactory.create(LateModule, new BunAdapter(), { logger: false }),
    );

    await app.fetch('/', send(new Uint8Array(5_000_000), 'video/mp4'));

    expect(await failed.promise).toHaveProperty('name', 'RequestAbortedError');
  });
});
