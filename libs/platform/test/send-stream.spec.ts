import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';

import { Controller, Get, Module, Res, StreamableFile } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '../src/index.ts';
import type { BunHttpResponse, NestBunApplication } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';

const ownFile = import.meta.path;

const buildFailing = (error: Error): Readable =>
  new Readable({
    read(): void {
      this.destroy(error);
    },
  });

describe('response.send() with a stream on BunAdapter', () => {
  let app: NestBunApplication;
  let handle: (response: BunHttpResponse) => unknown;

  @Controller()
  class StreamsController {
    @Get()
    public send(@Res() response: BunHttpResponse): unknown {
      return handle(response);
    }
  }

  @Module({ controllers: [StreamsController] })
  class StreamsModule {}

  const ask = async (handler: typeof handle, init?: RequestInit): Promise<Response> => {
    handle = handler;

    return fetch(await app.getUrl(), init);
  };

  beforeAll(async () => {
    app = await NestFactory.create<NestBunApplication>(StreamsModule, new BunAdapter(), {
      logger: false,
    });

    await app.listen(0, Loopback.host);
  });

  afterAll(async () => {
    await app.close();
  });

  it('sends its parts as binary, unless the handler has set a type', async () => {
    // When
    const plain = await ask((response) => response.send(Readable.from(['a', 'b'])));
    const typed = await ask((response) => response.type('text').send(Readable.from(['a'])));

    // Then
    expect([plain.headers.get('content-type'), await plain.text()]).toEqual([
      'application/octet-stream',
      'ab',
    ]);

    expect(typed.headers.get('content-type')).toBe('text/plain; charset=utf-8');
  });

  it('sends a Blob that is larger than one part', async () => {
    // Given
    const text = 'blob'.repeat(100_000);

    // When
    const response = await ask((answer) => answer.send(new Blob([text])));

    // Then
    expect(await response.text()).toBe(text);
  });

  it('answers 500 for a web stream that fails with a text', async () => {
    // Given
    const source = new ReadableStream({
      start: (controller): void => {
        controller.error('secret');
      },
    });

    // When
    const response = await ask((answer) => answer.send(source));

    // Then
    expect([response.status, await response.text()]).toEqual([500, 'Internal Server Error']);
  });

  it('sends a web stream', async () => {
    // When
    const response = await ask((answer) => answer.send(new Blob(['web']).stream()));

    // Then
    expect(response.headers.get('content-type')).toBe('application/octet-stream');
    expect(await response.text()).toBe('web');
  });

  it('sends a file with its length', async () => {
    // When
    const response = await ask((answer) => answer.send(createReadStream(ownFile)));

    // Then
    expect(await response.text()).toBe(await Bun.file(ownFile).text());
    expect(response.headers.get('content-length')).toBe(String(Bun.file(ownFile).size));
  });

  it.each<[string, () => unknown, string, string, string]>([
    ['a Blob', (): unknown => new Blob(['blob']), 'blob', 'application/octet-stream', '4'],
    [
      'a Blob with a type',
      (): unknown => new Blob(['<p>'], { type: 'text/html' }),
      '<p>',
      'text/html',
      '3',
    ],
    ['an empty Blob', (): unknown => new Blob([]), '', 'application/octet-stream', '0'],
    [
      'a part of Bun.file()',
      (): unknown => Bun.file(ownFile).slice(0, 6),
      'import',
      'text/javascript;charset=utf-8',
      '6',
    ],
  ])('sends %s', async (_name, build, body, type, length) => {
    // When
    const response = await ask((answer) => answer.send(build()));
    const head = await ask((answer) => answer.send(build()), { method: 'HEAD' });

    // Then
    expect([response.status, await response.text()]).toEqual([200, body]);
    expect(response.headers.get('content-type')).toBe(type);
    expect(response.headers.get('content-length')).toBe(length);
    expect(response.headers.has('content-disposition')).toBe(false);
    expect([head.status, head.headers.get('content-length')]).toEqual([200, length]);
  });

  it('answers 500 for a Bun.file() that is missing', async () => {
    // When
    const response = await ask((answer) => answer.send(Bun.file('/none/at/all')));

    // Then
    expect([response.status, await response.text()]).toEqual([500, 'Internal Server Error']);
  });

  it.each<[string, () => Readable, number, string]>([
    [
      'has a status of its own',
      (): Readable => buildFailing(Object.assign(new Error('secret'), { statusCode: 418 })),
      418,
      "I'm a Teapot",
    ],
    [
      'names its status as Express does',
      (): Readable => buildFailing(Object.assign(new Error('secret'), { status: 403 })),
      403,
      'Forbidden',
    ],
    [
      'has a status that is none',
      (): Readable => buildFailing(Object.assign(new Error('secret'), { statusCode: 200 })),
      500,
      'Internal Server Error',
    ],
    ['has none', (): Readable => buildFailing(new Error('secret')), 500, 'Internal Server Error'],
    [
      'is about a missing file',
      (): Readable => createReadStream('/none/at/all'),
      500,
      'Internal Server Error',
    ],
    ['is about a folder', (): Readable => createReadStream('/'), 404, 'Not Found'],
  ])('answers an error that %s, without its message', async (_name, build, status, body) => {
    // When
    const response = await ask((answer) => answer.send(build()));

    // Then
    expect([response.status, await response.text()]).toEqual([status, body]);
    expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('cuts an answer whose stream fails halfway', async () => {
    // Given
    const source = new Readable({ read: (): undefined => undefined });

    // When
    const answer = ask((response) => {
      source.push('half');
      setTimeout(() => source.destroy(new Error('secret')), 5);

      return response.send(source);
    });

    // Then
    await expect(answer.then((response) => response.text())).rejects.toThrow('socket connection');
  });

  it.each<[string, (response: BunHttpResponse) => void, string]>([
    ['a status without a body', (response): void => void response.status(204), ''],
    ['an answer that is out', (response): void => void response.send('first'), 'first'],
  ])('closes the stream after %s', async (_name, prepare, body) => {
    // Given
    const source = Readable.from(['late']);

    // When
    const response = await ask((answer) => {
      prepare(answer);

      return answer.send(source);
    });

    // Then
    expect(await response.text()).toBe(body);
    expect(source.destroyed).toBe(true);
  });

  it.each<[string, (source: Readable, response: BunHttpResponse) => unknown]>([
    ['response.send()', (source, response): unknown => response.send(source)],
    ['a StreamableFile', (source): StreamableFile => new StreamableFile(source)],
  ])('closes the stream given to %s after the client has left', async (_name, send) => {
    // Given: "close" has come before the stream
    const client = new AbortController();
    const source = createReadStream(ownFile);
    const isClosed = new Promise((resolve) => source.once('close', resolve));

    const answer = ask(
      async (response) => {
        const hasLeft = new Promise((resolve) => response.once('close', resolve));

        client.abort();
        await hasLeft;

        const result = send(source, response);

        if (result instanceof StreamableFile) app.getHttpAdapter().reply(response, result);
      },
      { signal: client.signal },
    );

    // Then
    await expect(answer).rejects.toMatchObject({ name: 'AbortError' });
    await isClosed;
    expect(source.destroyed).toBe(true);
  });

  it('closes the stream when the client leaves', async () => {
    // Given
    const client = new AbortController();
    const source = new Readable({ read: (): undefined => undefined });
    const isClosed = new Promise((resolve) => source.once('close', resolve));

    // When
    const response = await ask(
      (answer) => {
        source.push('first');

        return answer.send(source);
      },
      { signal: client.signal },
    );

    client.abort();

    // Then
    expect(response.status).toBe(200);
    await isClosed;
    expect(source.destroyed).toBe(true);
  });
});
