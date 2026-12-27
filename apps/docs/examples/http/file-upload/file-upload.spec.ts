import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

import { RunningApp } from '../../support/running-app.ts';
import { RunningExample } from '../../support/running-example.ts';
import { AppModule } from './app.module.ts';
import { limitSize } from './limit-size.ts';

const mega = 1024 * 1024;

const png = Uint8Array.fromBase64(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
);

const fill = (
  content: string | Uint8Array<ArrayBuffer>,
  field = 'photo',
): RequestInit => {
  const body = new FormData();

  body.append(field, new File([content], 'tom.png', { type: 'image/png' }));

  return { method: 'POST', body };
};

describe('HTTP / File upload', () => {
  let uploads: string;
  let app: RunningExample;

  beforeAll(async () => {
    uploads = await mkdtemp(join(tmpdir(), 'docs-uploads-'));
    app = await RunningExample.start('http/file-upload/main.ts', {
      UPLOADS: uploads,
    });
  });

  afterAll(async () => {
    await app[Symbol.asyncDispose]();
    await rm(uploads, { recursive: true });
  });

  /** The timeout of the test ends the wait. */
  const waitForFiles = async (count: number): Promise<void> => {
    // oxlint-disable-next-line no-await-in-loop -- looks again after a pause
    while ((await readdir(uploads)).length !== count) await Bun.sleep(1);
  };

  it('takes a file', async () => {
    expect(await (await app.fetch('/photos', fill(png))).json()).toEqual({
      name: 'tom.png',
      size: png.length,
    });
  });

  it.each([
    [413, 'File too large', fill(new Uint8Array(mega + 1))],
    [400, 'Unexpected file field - picture', fill(png, 'picture')],
    [
      400,
      'File is required',
      { method: 'POST', body: new URLSearchParams({ name: 'Tom' }) },
    ],
  ])('answers %i: %s', async (status, message, init) => {
    const response = await app.fetch('/photos', init);

    expect(response.status).toBe(status);
    expect(await response.json()).toHaveProperty('message', message);
  });

  it('looks into the file for its type', async () => {
    expect((await app.fetch('/portraits', fill(png))).status).toBe(201);
    expect(
      (await app.fetch('/portraits', fill('<script></script>'))).status,
    ).toBe(400);
  });

  it('looks into a file on the disk for its type, and removes what it refuses', async () => {
    const isRefused = await app.fetch('/clips', fill(png, 'video'));

    expect(isRefused.status).toBe(400);
    expect(await isRefused.json()).toHaveProperty('message', 'Send an MP4 video');
    await Bun.sleep(100);
    expect(await readdir(uploads)).toEqual([]);

    // The first box of an MP4 file: its size, its name, and the brand of the format
    const mp4 = new Uint8Array(5 * mega);

    mp4.set(new TextEncoder().encode('\0\0\0\u0018ftypmp42\0\0\0\0mp42isom'));

    const accepted = await app.fetch('/clips', fill(mp4, 'video'));
    const { id } = Object(await accepted.json());

    expect(accepted.status).toBe(201);
    expect(await readdir(uploads)).toEqual([id]);
    await rm(join(uploads, id));
  });

  it('writes a file above 128 MB to the disk, under a name of its own', async () => {
    const size = 130 * mega;
    const response = await app.fetch(
      '/videos',
      fill(new Uint8Array(size), 'video'),
    );
    const answer = Object(await response.json());

    expect(answer).toEqual({ id: expect.stringMatching(/^[\da-f]{32}$/), size });
    expect(await readdir(uploads)).toEqual([answer.id]);
  });

  it('writes a body to the disk part by part, and keeps nothing it refuses', async () => {
    const before = await readdir(uploads);
    const send = (body: Uint8Array<ArrayBuffer>[]): Promise<Response> =>
      app.fetch('/recordings', {
        method: 'POST',
        body: new Blob(body),
        headers: { 'Content-Type': 'video/mp4' },
      });

    const { id } = Object(await (await send([png])).json());

    expect(await Bun.file(join(uploads, id)).bytes()).toEqual(png);

    const client = new AbortController();
    const cut = app.fetch('/recordings', {
      method: 'POST',
      signal: client.signal,
      headers: { 'Content-Type': 'video/mp4' },
      body: new ReadableStream({
        start: (stream) => {
          stream.enqueue(png);
        },
      }),
    });

    await waitForFiles(before.length + 2);
    client.abort();
    await expect(cut).rejects.toBeInstanceOf(Error);

    await waitForFiles(before.length + 1);
    await rm(join(uploads, id));
  });

  it('keeps a JSON file that is sent as bytes, and refuses one that a parser took', async () => {
    const before = await readdir(uploads);
    const text = JSON.stringify({ name: 'Tom' });
    const send = (type: string): Promise<Response> =>
      app.fetch('/recordings', {
        method: 'POST',
        body: text,
        headers: { 'Content-Type': type },
      });

    const { id } = Object(await (await send('application/octet-stream')).json());

    expect(await Bun.file(join(uploads, id)).text()).toBe(text);
    expect((await send('application/json')).status).toBe(415);
    expect(await readdir(uploads)).toHaveLength(before.length + 1);

    await rm(join(uploads, id));
  });

  it('refuses a stream that is too long', async () => {
    const part = new Uint8Array(256 * mega);
    const read = async (count: number): Promise<number> => {
      let size = 0;

      for await (const { length } of limitSize(
        (async function* () {
          for (let i = 0; i < count; i++) yield part;
        })(),
      )) {
        size += length;
      }

      return size;
    };

    expect(await read(4)).toBe(1024 * mega);
    await expect(read(5)).rejects.toHaveProperty('status', 413);
  });

  it('sends a body on to a storage such as S3', async () => {
    const stored = new Map<string, number>();

    using storage = Bun.serve({
      port: 0,
      fetch: async (request) => {
        stored.set(
          new URL(request.url).pathname,
          (await request.arrayBuffer()).byteLength,
        );

        return new Response(null, { headers: { ETag: '"1"' } });
      },
    });

    await using sender = await RunningExample.start('http/file-upload/main.ts', {
      S3_ENDPOINT: storage.url.href,
      S3_BUCKET: 'cats',
      S3_ACCESS_KEY_ID: 'some id',
      S3_SECRET_ACCESS_KEY: 'some key',
    });

    const response = await sender.fetch('/backups', {
      method: 'POST',
      body: new Blob([png]),
      headers: { 'Content-Type': 'video/mp4' },
    });
    const { id } = Object(await response.json());

    expect(stored).toEqual(new Map([[`/cats/${id}`, png.length]]));
  });

  it('gets no body with the 413 of Bun, without the larger limit', async () => {
    await using strict = await RunningApp.start(
      await NestFactory.create(AppModule, new BunAdapter(), { logger: false }),
    );

    const response = await strict.fetch(
      '/photos',
      fill(new Uint8Array(129 * mega)),
    );

    expect([response.status, await response.text()]).toEqual([413, '']);
  });
});
