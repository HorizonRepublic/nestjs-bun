import type { INestApplication } from '@nestjs/common';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import type { BunHttpRequest, BunHttpResponse } from '../src/index.ts';
import { BunAdapter } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';
import { RawHttp } from '../src/testing/raw-http.ts';

@Module({})
class EmptyModule {}

const injected = 'a\r\nX-Evil: 1\r\n\r\nbody';

// Some of it is the work of Bun, which an upgrade must not weaken unnoticed
describe('What BunAdapter refuses', () => {
  let app: INestApplication;
  let port: number;
  let respond: (response: BunHttpResponse) => unknown;

  const handle = jest.fn((_request: BunHttpRequest, response: BunHttpResponse) => {
    respond(response);
    if (!response.headersSent) response.end();
  });

  beforeAll(async () => {
    const adapter = new BunAdapter();

    app = await NestFactory.create(EmptyModule, adapter, { logger: false });
    adapter.all('/{*path}', handle);
    await app.listen(0, Loopback.host);
    port = Loopback.readPort(app.getHttpServer());
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    handle.mockClear();
    respond = (): void => undefined;
  });

  it('answers a plain request, so that the cases below fail for their own reason', async () => {
    // When
    const sut = await RawHttp.send(port, 'POST / HTTP/1.1\r\nHost: h.test');

    // Then
    expect(RawHttp.readStatus(sut)).toBe(200);
  });

  it.each([
    ['no Host', [], 400],
    ['two Host headers', ['Host: a.test', 'Host: b.test'], 400],
    ['a length and chunks', ['Host: h', 'Content-Length: 4', 'Transfer-Encoding: chunked'], 400],
    ['two different lengths', ['Host: h', 'Content-Length: 2', 'Content-Length: 3'], 400],
    ['a length with a sign', ['Host: h', 'Content-Length: +2'], 400],
    ['an unknown transfer coding', ['Host: h', 'Transfer-Encoding: xchunked'], 400],
    ['a space before the colon', ['Host: h', 'Content-Length : 2'], 400],
    ['a folded header', ['Host: h', 'X-A: 1', ' 2'], 400],
    ['a bare CR in a value', ['Host: h', 'X-A: 1\r2'], 400],
    ['a NUL in a value', ['Host: h', 'X-A: 1\0'], 400],
    ['a header of 20 KB', ['Host: h', `X-A: ${'a'.repeat(20_000)}`], 431],
    ['1500 headers', ['Host: h', ...Array.from({ length: 1500 }, (_, i) => `x${i}: 1`)], 431],
  ])('a request with %s', async (_what, headers, status) => {
    // When
    const sut = await RawHttp.send(port, ['POST / HTTP/1.1', ...headers].join('\r\n'));

    // Then
    expect(RawHttp.readStatus(sut)).toBe(status);
    expect(handle).not.toHaveBeenCalled();
  });

  it.each([
    ['chunks with a size that is no number', 'Transfer-Encoding: chunked', 'zz\r\n', ['/first']],
    ['a length', 'Content-Length: 38', '', ['/first', '/last']],
  ])(
    'to take a body with %s for a request, when nobody reads it',
    async (_what, header, start, urls) => {
      // Given
      const first = `POST /first HTTP/1.1\r\nHost: h.test\r\n${header}\r\n\r\n`;
      const hidden = 'GET /hidden HTTP/1.1\r\nHost: h.test\r\n\r\n';

      // When
      await RawHttp.send(port, `${first}${start}${hidden}GET /last HTTP/1.1\r\nHost: h.test`);

      // Then
      expect(handle.mock.calls.map(([{ url }]) => url)).toEqual(urls);
    },
  );

  it.each<[string, (response: BunHttpResponse) => unknown, number]>([
    ['a header', (response): unknown => response.setHeader('X-A', injected), 500],
    ['a list of headers', (response): unknown => response.setHeader('X-A', [injected]), 500],
    [
      'the name of a header',
      (response): unknown => response.setHeader('X-A: 1\r\nX-Evil', '1'),
      500,
    ],
    [
      'the path of a cookie',
      (response): unknown => response.cookie('n', 'v', { path: injected }),
      500,
    ],
    ['the value of a cookie', (response): unknown => response.cookie('n', injected), 200],
    [
      'a redirect',
      (response): void => {
        response.redirect(`/${injected}`);
      },
      302,
    ],
  ])('a line break in %s', async (_what, action, status) => {
    // Given
    respond = action;

    // When
    const sut = await RawHttp.send(port, 'GET / HTTP/1.1\r\nHost: h.test');

    // Then
    expect(RawHttp.readStatus(sut)).toBe(status);
    expect(sut).not.toMatch(/^x-evil:/im);
  });

  it('names neither itself nor Bun in an answer', async () => {
    // When
    const sut = await RawHttp.send(port, 'GET /none HTTP/1.1\r\nHost: h.test');

    // Then
    expect(RawHttp.readStatus(sut)).toBe(200);
    expect(sut).not.toMatch(/^(server|x-powered-by):/im);
  });
});
