import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';
import type { BunAdapterOptions } from '@nestjs-bun/platform';

import { RunningApp } from '../../support/running-app.ts';
import { RunningExample } from '../../support/running-example.ts';
import { AppModule } from './app.module.ts';
import { LimitExamples } from './options.ts';

const kilobyte = 1024;
const frame = JSON.stringify({ name: '' }).length;

const start = async (adapter = new BunAdapter()): Promise<RunningApp> =>
  RunningApp.start(
    await NestFactory.create(AppModule, adapter, { logger: false }),
  );

const send = (
  app: RunningApp | RunningExample,
  body: string,
  type = 'application/json',
): Promise<Response> =>
  app.fetch('/cats', { method: 'POST', body, headers: { 'content-type': type } });

const writeCat = (bytes: number): string =>
  JSON.stringify({ name: 'x'.repeat(bytes - frame) });

const writeForm = (fields: number): string =>
  Array.from({ length: fields }, (_, index) => `name${index}=Tom`).join('&');

const nest = (levels: number): string => '['.repeat(levels) + ']'.repeat(levels);

describe('Production / Limits and timeouts', () => {
  it('takes 100 KB of JSON', async () => {
    await using app = await start();

    expect((await send(app, writeCat(100 * kilobyte))).status).toBe(201);

    const refused = await send(app, writeCat(100 * kilobyte + 1));

    expect(refused.status).toBe(413);

    expect(await refused.json()).toEqual({
      statusCode: 413,
      message: 'request entity too large',
    });
  });

  it('takes more with a higher limit, for JSON alone', async () => {
    await using app = await RunningExample.start(
      'production/limits-and-timeouts/main.ts',
    );

    const form = `name=${'x'.repeat(100 * kilobyte)}`;

    expect((await app.fetch(`/cats/${'x'.repeat(500)}`)).status).toBe(200);
    expect((await send(app, writeCat(kilobyte ** 2))).status).toBe(201);
    expect((await send(app, writeCat(kilobyte ** 2 + 1))).status).toBe(413);
    expect(
      (await send(app, form, 'application/x-www-form-urlencoded')).status,
    ).toBe(413);
  });

  it.each([
    [
      'fields of a form',
      writeForm,
      1000,
      413,
      'application/x-www-form-urlencoded',
    ],
    ['levels of JSON', nest, 5000, 400, 'application/json'],
  ] as const)('counts %s', async (_what, write, limit, status, type) => {
    await using app = await start();

    expect((await send(app, write(limit), type)).status).toBe(201);
    expect((await send(app, write(limit + 1), type)).status).toBe(status);
  });

  it.each<[string, string, number, number]>([
    ['100 characters of a parameter', `/cats/${'x'.repeat(100)}`, 200, 0],
    ['101 characters of a parameter', `/cats/${'x'.repeat(101)}`, 414, 0],
    ['a header of 15 KB', '/cats/Tom', 200, 15],
    ['a header of 17 KB', '/cats/Tom', 431, 17],
  ])('answers %s', async (_what, path, status, size) => {
    await using app = await start();

    const headers = { note: 'x'.repeat(size * kilobyte) };

    expect((await app.fetch(path, { headers })).status).toBe(status);
  });

  it('takes longer parameters', async () => {
    await using app = await start(LimitExamples.acceptLongParams());

    expect((await app.fetch(`/cats/${'x'.repeat(500)}`)).status).toBe(200);
    expect((await app.fetch(`/cats/${'x'.repeat(501)}`)).status).toBe(414);
  });

  it('knows the names of Node.js', async () => {
    const app = await NestFactory.create(
      AppModule,
      LimitExamples.waitForUploads(),
      {
        logger: false,
      },
    );

    LimitExamples.useNodeNames(app);

    const server = app.getHttpServer();

    expect([server.keepAliveTimeout, server.requestTimeout]).toEqual([
      75_000, 120_000,
    ]);

    expect(() => {
      server.maxConnections = 10;
    }).toThrow('"maxConnections" of the HTTP server is not supported');

    await app.close();
  });

  it('has the defaults of the table', async () => {
    const app = await NestFactory.create(AppModule, new BunAdapter(), {
      logger: false,
    });
    const { keepAliveTimeout, requestTimeout } = app.getHttpServer();

    expect([keepAliveTimeout, requestTimeout]).toEqual([10_000, 60_000]);

    await app.close();
  });

  it.each<[BunAdapterOptions, string]>([
    [
      { idleTimeout: 30 },
      'use milliseconds, not the seconds of Bun.serve: 0 for no limit, or 1000',
    ],
    [
      { idleTimeout: 256_000 },
      'use milliseconds from 0, for no limit, to 255000',
    ],
    [{ maxPathSegments: 100 }, 'use an integer from 1 to 99'],
  ])('refuses %p', (options, message) => {
    expect(() => new BunAdapter(options)).toThrow(message);
  });
});
