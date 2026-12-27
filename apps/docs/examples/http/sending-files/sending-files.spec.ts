import { createReadStream } from 'node:fs';
import { mkdtemp, readdir, rm, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Controller, Get, Module, Res, StreamableFile } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import compression from 'compression';
import { create } from 'content-disposition';
import session from 'express-session';

import { BunAdapter } from '@nestjs-bun/platform';
import type { BunHttpResponse } from '@nestjs-bun/platform';

import { RunningApp } from '../../support/running-app.ts';
import { RunningExample } from '../../support/running-example.ts';

const csv = 'name,breed\nTom,Maine Coon\nMia,Siamese\n';

const read = ({ status, headers }: Response, ...names: string[]): unknown[] => [
  status,
  ...names.map((name) => headers.get(name)),
];

describe('HTTP / Sending files', () => {
  let folder: string;
  let app: RunningExample;

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'docs-exports-'));
    app = await RunningExample.start('http/sending-files/main.ts', {
      TMPDIR: folder,
    });
  });

  afterAll(async () => {
    await app[Symbol.asyncDispose]();
    await rm(folder, { recursive: true });
  });

  const askFor = async (name: string, headers = {}): Promise<Response> =>
    app.fetch(`/documents/${name}`, { headers });

  it('sends a StreamableFile with its length', async () => {
    const response = await app.fetch('/reports/cats');

    expect(read(response, 'content-type', 'content-length')).toEqual([
      200,
      'text/csv',
      '38',
    ]);
    expect(await response.text()).toBe(csv);
  });

  it.each(['/reports/cats', '/photos/cats.csv'])(
    'answers a range of %s',
    async (path) => {
      const part = await app.fetch(path, { headers: { Range: 'bytes=0-9' } });
      const beyond = await app.fetch(path, { headers: { Range: 'bytes=100-' } });

      expect(read(part, 'content-range')).toEqual([206, 'bytes 0-9/38']);
      expect(await part.text()).toBe('name,breed');
      expect(read(beyond, 'content-range')).toEqual([416, 'bytes */38']);
    },
  );

  it('sends a file with its type and version, and not again', async () => {
    const response = await app.fetch('/photos/tom.svg');
    const etag = response.headers.get('etag') ?? '';

    expect(
      read(response, 'content-type', 'cache-control', 'content-disposition'),
    ).toEqual([200, 'image/svg+xml', 'public, max-age=86400', 'inline']);

    const again = await app.fetch('/photos/tom.svg', {
      headers: { 'If-None-Match': etag },
    });

    expect(etag).not.toBe('');
    expect(again.status).toBe(304);
  });

  it.each([
    [404, 'kitty.svg'],
    [404, '.env'],
    [403, '..%2Fmain.ts'],
  ])('answers %i for %s', async (status, name) => {
    expect((await app.fetch(`/photos/${name}`)).status).toBe(status);
  });

  it('sends a file to be saved under another name', async () => {
    const response = await app.fetch('/downloads/tom.svg');

    expect(read(response, 'content-disposition')).toEqual([
      200,
      'attachment; filename="My cat tom.svg"',
    ]);
  });

  it('writes a name in any letters as ASCII', () => {
    expect(create('Zo\u00EB.svg')).toBe(
      'attachment; filename="Zo?.svg"; filename*=UTF-8\'\'Zo%C3%AB.svg',
    );

    expect(create('\u041A\u0456\u0442.svg')).toBe(
      'attachment; filename="???.svg"; filename*=UTF-8\'\'%D0%9A%D1%96%D1%82.svg',
    );
  });

  it('sends a private file to its user alone, and to no shared cache', async () => {
    const own = await askFor('passport.txt', { Authorization: 'Bearer a1b2c3' });

    expect(read(own, 'cache-control')).toEqual([200, 'private, no-cache']);
    expect(await own.text()).toStartWith('Tom');
    expect(
      await (
        await askFor('passport.txt', { Authorization: 'Bearer d4e5f6' })
      ).text(),
    ).toStartWith('Rex');
    expect((await askFor('passport.txt')).status).toBe(401);
    expect(
      (
        await askFor('..%2Fbob%2Fpassport.txt', {
          Authorization: 'Bearer a1b2c3',
        })
      ).status,
    ).toBe(403);
  });

  it('removes a file once it is sent', async () => {
    const response = await app.fetch('/exports/cats');

    expect(await response.text()).toBe('name,breed\nTom,Maine Coon\n');

    // It goes a moment after the answer; the timeout of the test ends the wait
    // oxlint-disable-next-line no-await-in-loop -- looks again after a pause
    while ((await readdir(folder)).length > 0) await Bun.sleep(1);

    expect(await readdir(folder)).toEqual([]);
  });

  it('keeps the length of a stream with a start, but answers no range', async () => {
    @Controller()
    class PartController {
      @Get()
      read() {
        const path = join(import.meta.dirname, 'files', 'cats.csv');

        return new StreamableFile(createReadStream(path, { start: 5 }));
      }
    }

    @Module({ controllers: [PartController] })
    class PartModule {}

    await using part = await RunningApp.start(
      await NestFactory.create(PartModule, new BunAdapter(), { logger: false }),
    );
    const response = await part.fetch('/', { headers: { Range: 'bytes=0-1' } });

    expect(read(response, 'content-length')).toEqual([200, '33']);
  });

  it.each([
    ['loses', 'compression', compression()],
    [
      'keeps',
      'express-session',
      session({ secret: 'some', resave: false, saveUninitialized: false }),
    ],
  ])(
    '%s the length and the ranges of a file behind %s',
    async (outcome, _name, middleware) => {
      const large = join(folder, 'large.csv');

      await Bun.write(large, csv.repeat(10_000));

      @Controller()
      class LargeController {
        @Get('sent')
        send(@Res() response: BunHttpResponse) {
          response.sendFile(large);
        }

        @Get('streamed')
        stream() {
          return new StreamableFile(createReadStream(large));
        }
      }

      @Module({ controllers: [LargeController] })
      class LargeModule {}

      const nest = await NestFactory.create(LargeModule, new BunAdapter(), {
        logger: false,
      });

      nest.use(middleware);

      await using measured = await RunningApp.start(nest);
      const ask = (path: string, headers = {}): Promise<Response> =>
        measured.fetch(path, {
          headers: { 'Accept-Encoding': 'identity', ...headers },
        });
      const part = { Range: 'bytes=0-3' };

      const isKept = outcome === 'keeps';
      const length = isKept ? String(Bun.file(large).size) : null;

      expect(read(await ask('/sent'), 'content-length')).toEqual([200, length]);
      expect(read(await ask('/streamed'), 'content-length')).toEqual([
        200,
        length,
      ]);
      expect(await (await ask('/sent', part)).text()).toBe('name');
      expect((await ask('/streamed', part)).status).toBe(isKept ? 206 : 200);
    },
  );

  it('may remove the file of a StreamableFile when it closes', async () => {
    const path = join(folder, 'once.csv');
    const removed = Promise.withResolvers<void>();

    @Controller()
    class OnceController {
      @Get()
      async read() {
        await Bun.write(path, csv.repeat(100_000));

        const file = createReadStream(path);

        file.once('close', () => {
          void unlink(path).then(removed.resolve, removed.reject);
        });

        return new StreamableFile(file);
      }

      @Get('blob')
      blob(@Res() response: BunHttpResponse) {
        response.send(new Blob(['Tom'], { type: 'text/plain' }));
      }

      @Get('missing')
      missing() {
        return new StreamableFile(createReadStream(join(folder, 'none.csv')));
      }
    }

    @Module({ controllers: [OnceController] })
    class OnceModule {}

    await using once = await RunningApp.start(
      await NestFactory.create(OnceModule, new BunAdapter(), { logger: false }),
    );

    expect(await (await once.fetch('/')).text()).toHaveLength(
      csv.length * 100_000,
    );
    await removed.promise;
    expect(await Bun.file(path).exists()).toBeFalse();
    expect(await (await once.fetch('/blob')).text()).toBe('Tom');
    expect((await once.fetch('/missing')).status).toBe(400);
  });
});
