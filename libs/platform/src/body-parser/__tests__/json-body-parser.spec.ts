import { HttpStatus } from '@nestjs/common';

import { RequestBodyError } from '../../errors/request-body.error.ts';
import { JsonBodyParser } from '../json-body-parser.ts';

const buildRequest = (
  body: string | Uint8Array<ArrayBuffer> | ReadableStream,
  headers: Record<string, string> = {},
): Request => {
  const length = body instanceof ReadableStream ? undefined : Buffer.byteLength(body);

  return new Request('http://localhost/', {
    method: 'POST',
    body,
    headers: {
      'content-type': 'application/json',
      ...(length === undefined ? {} : { 'content-length': String(length) }),
      ...headers,
    },
  });
};

const utf16 = (text: string, isBigEndian: boolean): Uint8Array<ArrayBuffer> => {
  const bytes = Buffer.from(text, 'utf16le');

  return new Uint8Array(isBigEndian ? bytes.swap16() : bytes);
};

const buildStream = (text: string): ReadableStream => new Blob([text]).stream();

describe('JsonBodyParser.read on a request without a JSON body', () => {
  it.each([
    ['POST', { 'content-type': 'application/json' }],
    ['POST', { 'content-type': 'application/jsonx', 'content-length': '2' }],
    ['POST', { 'content-length': '2' }],
    ['GET', { 'content-type': 'application/json', 'content-length': '2' }],
  ])('gives null for a %s with %j', (method, headers) => {
    expect(JsonBodyParser.read(new Request('http://localhost/', { method, headers }))).toBeNull();
  });
});

describe('JsonBodyParser.read', () => {
  it.each([
    ['{"a":[1,"\u00e9"]}', { a: [1, '\u00e9'] }],
    [' \n[]', []],
    ['\uFEFF{"a":1}', { a: 1 }],
    ['', {}],
    ['{"constructor":"name","note":"__proto__"}', { constructor: 'name', note: '__proto__' }],
    ['{"constructor":null}', { constructor: null }],
  ])('parses %j', async (body, expected) => {
    expect(await JsonBodyParser.read(buildRequest(body))).toEqual(expected);
  });

  it.each([
    ['utf-16le', false],
    ['utf-16be', true],
    ['utf-16', false],
    ['utf-16', true],
  ])('decodes %s (big endian: %p)', async (charset, isBigEndian) => {
    // Given
    const request = buildRequest(utf16('{"a":1}', isBigEndian), {
      'content-type': `application/json; charset=${charset}`,
    });

    // When / Then
    expect(await JsonBodyParser.read(request)).toEqual({ a: 1 });
  });

  it.each([
    ['{"a":', HttpStatus.BAD_REQUEST, {}],
    ['"text"', HttpStatus.BAD_REQUEST, {}],
    ['  ', HttpStatus.BAD_REQUEST, {}],
    ['{"a":[{"__proto__":{}}]}', HttpStatus.BAD_REQUEST, {}],
    [String.raw`{"\u005f_proto__":{}}`, HttpStatus.BAD_REQUEST, {}],
    ['{"constructor":{"prototype":{}}}', HttpStatus.BAD_REQUEST, {}],
    [
      '{}',
      HttpStatus.UNSUPPORTED_MEDIA_TYPE,
      { 'content-type': 'application/json; charset=latin1' },
    ],
    [
      '{}',
      HttpStatus.UNSUPPORTED_MEDIA_TYPE,
      { 'content-type': 'application/json; charset=utf-99' },
    ],
    ['{}', HttpStatus.UNSUPPORTED_MEDIA_TYPE, { 'content-encoding': 'gzip' }],
    ['{}', HttpStatus.BAD_REQUEST, { 'content-length': '2, 2' }],
  ])('refuses %j with %d', async (body, statusCode, headers) => {
    // When: some refusals come before the body is read, so they throw at once
    const read = (async (): Promise<unknown> => JsonBodyParser.read(buildRequest(body, headers)))();

    // Then
    await expect(read).rejects.toBeInstanceOf(RequestBodyError);
    await expect(read).rejects.toHaveProperty('statusCode', statusCode);
  });

  it.each([
    { 'content-encoding': 'Identity' },
    { 'content-encoding': '' },
    { 'content-type': 'application/json; charset=' },
    { 'content-type': 'application/json, application/json' },
  ])('reads a plain body sent with %j', async (headers) => {
    expect(await JsonBodyParser.read(buildRequest('[1]', headers))).toEqual([1]);
  });

  it.each([
    ['\uFEFF', 20, false],
    ['\uFEFF', 20, true],

    // As many letters as ASCII characters: neither order is likelier, so little endian it is
    ['', 4, false],
  ])('finds the byte order of utf-16 (mark: %j, letters: %d)', async (mark, count, isBigEndian) => {
    // Given: these letters look like ASCII of the other byte order
    const letters = '\u0100'.repeat(count);
    const body = utf16(`${mark}["${letters}"]`, isBigEndian);

    // When / Then
    expect(
      await JsonBodyParser.read(
        buildRequest(body, { 'content-type': 'application/json; charset=utf-16' }),
      ),
    ).toEqual([letters]);
  });

  it('answers 400 when the client goes away before the body ends', async () => {
    // Given
    const broken = new ReadableStream({
      pull: (controller): void => {
        controller.error(new Error('connection lost'));
      },
    });

    // When
    const read = JsonBodyParser.read(buildRequest(broken, { 'transfer-encoding': 'chunked' }));

    // Then
    await expect(read).rejects.toHaveProperty('statusCode', HttpStatus.BAD_REQUEST);
  });

  it('keeps the body out of the error message', async () => {
    await expect(JsonBodyParser.read(buildRequest('"secret"'))).rejects.toHaveProperty(
      'message',
      'The JSON body must be an object or an array',
    );
  });

  it('takes a body of unknown length up to the limit exactly', async () => {
    // Given
    const chunked = { 'transfer-encoding': 'chunked' };
    const atLimit = `["${'x'.repeat(JsonBodyParser.limit - 4)}"]`;

    // When / Then
    expect(await JsonBodyParser.read(buildRequest(buildStream(atLimit), chunked))).toBeArray();

    await expect(
      JsonBodyParser.read(buildRequest(buildStream(`${atLimit} `), chunked)),
    ).rejects.toHaveProperty('statusCode', HttpStatus.PAYLOAD_TOO_LARGE);
  });

  it('reads a nesting too deep for recursion', async () => {
    // Given
    const depth = 40_000;
    const body = `${'['.repeat(depth)}"__proto__"${']'.repeat(depth)}`;

    // When / Then
    expect(await JsonBodyParser.read(buildRequest(body))).toBeArray();
  });

  it('reads the media type in any case and a DELETE body', async () => {
    // Given
    const request = new Request('http://localhost/', {
      method: 'DELETE',
      body: '[1]',
      headers: { 'content-type': 'APPLICATION/json; charset=UTF-8', 'content-length': '3' },
    });

    // When / Then
    expect(await JsonBodyParser.read(request)).toEqual([1]);
  });

  it('takes a body of exactly the limit and refuses one byte more', async () => {
    // Given
    const atLimit = `["${'x'.repeat(JsonBodyParser.limit - 4)}"]`;

    // When / Then
    expect(await JsonBodyParser.read(buildRequest(atLimit))).toBeArray();

    expect(() => JsonBodyParser.read(buildRequest(`${atLimit} `))).toThrow(
      'request entity too large',
    );
  });

  it('stops reading a body of unknown length once it passes the limit', async () => {
    // Given
    const chunk = new Uint8Array(JsonBodyParser.limit / 4).fill(0x20);
    let pulls = 0;
    let isCancelled = false;

    const endless = new ReadableStream({
      pull: (controller): void => {
        pulls++;
        controller.enqueue(chunk);
      },
      cancel: (): void => {
        isCancelled = true;
      },
    });

    // When
    const read = JsonBodyParser.read(buildRequest(endless, { 'transfer-encoding': 'chunked' }));

    // Then
    await expect(read).rejects.toHaveProperty('statusCode', HttpStatus.PAYLOAD_TOO_LARGE);
    expect(isCancelled).toBe(true);
    expect(pulls).toBeLessThan(10);
  });
});
