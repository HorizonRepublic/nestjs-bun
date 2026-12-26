import { once } from 'node:events';

import { BodyParsers } from '../src/body-parser/body-parsers.ts';
import type { BunHttpResponse } from '../src/index.ts';
import { TestingRequest } from '../src/testing/testing-request.ts';

type Send = (response: BunHttpResponse, text: string) => void;

const large = 100_000;

const kinds: readonly [string, Send][] = [
  [
    'write() behind cork()',
    (response, text): void => {
      response.write('first');
      response.cork();
      response.write(text);
      response.end();
    },
  ],
  ['send()', (response, text): void => void response.send(text)],
  ['send() of bytes', (response, text): void => void response.type('text').send(Buffer.from(text))],
  ['json()', (response, text): void => void response.json({ text })],
  [
    'write()',
    (response, text): void => {
      response.write(text);
      response.end('last');
    },
  ],
];

describe('The seconds a client has to take an answer', () => {
  it.each(
    kinds.flatMap(([name, send]) => [
      [name, 10, 10, send] as const,
      [name, large, 120, send] as const,
    ]),
  )('after %s of %d characters are %d', (_name, size, seconds, send) => {
    // Given
    const limits: number[] = [];

    const { res } = TestingRequest.create(
      undefined,
      {},
      { timeout: (_request, limit) => limits.push(limit) },
    );

    // When
    send(res, 'x'.repeat(size));

    // Then
    expect(limits.at(-1)).toBe(seconds);
  });

  it.each([
    ['\u0457', 40_000, 120],
    ['\u0457', 30_000, 10],
    ['x', 40_000, 10],
  ])('count the bytes of "%s", %d times: %d', (letter, count, seconds) => {
    // Given
    const limits: number[] = [];

    const { res } = TestingRequest.create(
      undefined,
      {},
      { timeout: (_request, limit) => limits.push(limit) },
    );

    // When
    res.send(letter.repeat(count));

    // Then
    expect(limits.at(-1)).toBe(seconds);
  });

  it('are those of a large answer also while a part of the body is awaited', async () => {
    // Given
    const limits: number[] = [];

    const silent = new ReadableStream({
      start: (controller): void => {
        controller.enqueue(new TextEncoder().encode('abc'));
      },
    });

    const sut = TestingRequest.wrap(
      new Request('http://localhost/', { method: 'POST', body: silent }),
      { timeout: (_request, limit) => limits.push(limit) },
    );

    await once(sut, 'data');
    await Bun.sleep(5);

    // When
    sut.res.send('x'.repeat(large));

    // Then
    expect(limits.at(-1)).toBe(120);
  });

  it.each<[string, Record<string, string>, number]>([
    ['a large body', { 'content-length': '20000000' }, 60],
    ['a body in chunks', { 'transfer-encoding': 'chunked' }, 60],
    ['a small body', { 'content-length': '100' }, 10],
  ])('are more while it may still send %s', (_name, headers, seconds) => {
    // Given
    const limits: number[] = [];

    const sut = TestingRequest.create(undefined, headers, {
      timeout: (_request, limit) => limits.push(limit),
    });

    sut.expectsBody = true;

    // When
    sut.res.status(404).end();

    // Then
    expect(limits.at(-1)).toBe(seconds);
  });

  it.each<[string, string, Record<string, string>, boolean, number]>([
    ['refused for its length', 'https', { 'content-length': '2000000' }, false, 0],
    ['refused for its encoding', 'https', { 'content-encoding': 'foo' }, false, 0],
    [
      'refused for its charset',
      'https',
      { 'content-type': 'application/json; charset=foo' },
      false,
      0,
    ],
    ['broken', 'https', { 'content-encoding': 'gzip' }, false, 0],
    ['read', 'https', {}, false, 0],
    ['read', 'http', {}, false, 60],
    ['too large, with its rest on the way to a listener', 'https', {}, true, 60],
  ])(
    'are none for a slow handler once a body is %s over %s, %j',
    async (_what, protocol, headers, isShared, seconds) => {
      // Given
      const limits: number[] = [60];
      const parsers = new BodyParsers();

      parsers.add('json', isShared ? { limit: 1 } : {}, false);

      const endless = new ReadableStream({
        start: (controller): void => {
          controller.enqueue(new TextEncoder().encode('{}'));
        },
      });

      const sut = TestingRequest.wrap(
        new Request('http://localhost/', {
          method: 'POST',
          body: isShared ? endless : '{}',
          headers: { 'content-type': 'application/json', 'content-length': '2', ...headers },
        }),
        {
          protocol: protocol === 'https' ? 'https' : 'http',
          timeout: (_request, limit) => limits.push(limit),
        },
      );

      if (isShared) {
        sut.show();
        sut.on('data', () => undefined);
      }

      // When
      await Promise.try(() => parsers.read(sut)).catch(() => undefined);

      // A listener may still have to take the part that has come
      await Bun.sleep(5);

      // Then
      expect(limits.at(-1)).toBe(seconds);
    },
  );

  it.each([
    ['data', 'takes', '{}'],
    ['end', 'takes', '{}'],
    ['data', 'refuses', 'x'.repeat(200_000)],
    ['end', 'refuses', 'x'.repeat(200_000)],
  ])(
    'are none for a slow handler over https, also with a listener of %s that comes late to a body that a parser %s',
    async (event, _kind, text) => {
      // Given
      const limits: number[] = [60];
      const parsers = new BodyParsers();

      parsers.add('json', {}, false);

      const sut = TestingRequest.wrap(
        new Request('http://localhost/', {
          method: 'POST',
          body: text,
          headers: { 'content-type': 'application/json', 'transfer-encoding': 'chunked' },
        }),
        { protocol: 'https', timeout: (_request, limit) => limits.push(limit) },
      );

      sut.show();

      // When
      const body = parsers.read(sut);

      sut.on(event, () => undefined);
      await body?.catch(() => undefined);
      await Bun.sleep(5);

      // Then
      expect(limits.at(-1)).toBe(0);
    },
  );

  it('are lifted for an answer in parts again once a parser has refused the body', async () => {
    // Given
    const limits: number[] = [];

    const sut = TestingRequest.wrap(
      new Request('http://localhost/', {
        method: 'POST',
        body: 'no gzip',
        headers: {
          'content-type': 'application/json',
          'content-encoding': 'gzip',
          'content-length': '7',
        },
      }),
      { timeout: (_request, limit) => limits.push(limit) },
    );

    const parsers = new BodyParsers();

    parsers.add('json', {}, false);
    sut.show();
    await expect(parsers.read(sut)).rejects.toThrow('invalid compressed body');

    // When
    sut.res.write('part');
    await new Promise(setImmediate); // small parts leave a moment later

    // Then
    expect(limits.at(-1)).toBe(0);
  });

  it('are those of a body while the client may still send the rest of one that was refused', async () => {
    // Given
    const limits: number[] = [];

    const sut = TestingRequest.wrap(
      new Request('http://localhost/', {
        method: 'POST',
        body: 'x'.repeat(200_000),
        headers: { 'content-type': 'application/json', 'transfer-encoding': 'chunked' },
      }),
      { timeout: (_request, limit) => limits.push(limit) },
    );

    const parsers = new BodyParsers();

    parsers.add('json', {}, false);
    sut.expectsBody = true;
    await expect(parsers.read(sut)).rejects.toThrow('too large');

    // When
    sut.res.send('no');

    // Then
    expect(limits.at(-1)).toBe(60);
  });

  it.each([
    ['takes', '{}'],
    ['refuses', '{'],
  ])(
    'are lifted again for an answer that began before a parser %s the body',
    async (_kind, body) => {
      // Given
      const limits: number[] = [];

      const sut = TestingRequest.wrap(
        new Request('http://localhost/', {
          method: 'POST',
          body,
          headers: { 'content-type': 'application/json', 'content-length': String(body.length) },
        }),
        { timeout: (_request, limit) => limits.push(limit) },
      );

      const parsers = new BodyParsers();

      parsers.add('json', {}, false);
      sut.show();
      sut.res.write('part');

      // When
      await parsers.read(sut)?.catch(() => undefined);

      // Then
      expect(limits.slice(-2)).toEqual([60, 0]);
    },
  );

  it.each(['data', 'end'])(
    'hold for a parsed body as a whole, also when middleware listens for "%s"',
    async (event) => {
      // Given
      const limits: number[] = [];
      const text = JSON.stringify({ name: 'Tom' });

      const parts = new ReadableStream<Uint8Array>({
        start: async (controller): Promise<void> => {
          for (const letter of text) {
            controller.enqueue(Buffer.from(letter));
            // oxlint-disable-next-line no-await-in-loop -- one after the other, as from a slow client
            await new Promise(setImmediate);
          }

          controller.close();
        },
      });

      const sut = TestingRequest.wrap(
        new Request('http://localhost/', {
          method: 'POST',
          body: parts,
          headers: { 'content-type': 'application/json', 'transfer-encoding': 'chunked' },
        }),
        { timeout: (_request, limit) => limits.push(limit) },
      );

      const parsers = new BodyParsers();

      parsers.add('json', {}, false);
      sut.show();
      sut.on(event, () => undefined);

      // When
      const body = await parsers.read(sut);

      // Then
      expect(body).toEqual({ name: 'Tom' });
      expect(limits.at(-1)).toBe(0);
      expect(limits.filter((limit) => limit === 60).length).toBeLessThanOrEqual(2);
    },
  );

  it.each([
    ['https', 100_000, 1],
    ['https', 100, 0],
    ['http', 100_000, 0],
  ] as const)(
    'are waited for by a closing server over %s after %d bytes: %d',
    (protocol, size, count) => {
      // Given
      const noteLargeAnswer = jest.fn();
      const request = TestingRequest.create(undefined, {}, { protocol });
      const settings: object = Object(Reflect.get(request, 'adapterSettings'));

      Reflect.set(request, 'adapterSettings', {
        ...settings,
        getServer: () => ({ noteLargeAnswer }),
      });

      // When
      request.res.send('x'.repeat(size));

      // Then
      expect(noteLargeAnswer).toHaveBeenCalledTimes(count);
    },
  );
});
