import { HttpStatus, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '../src/index.ts';
import type { BunHttpRequest, BunHttpResponse, NestBunApplication } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';
import { TestingRequest } from '../src/testing/testing-request.ts';

@Module({})
class EmptyModule {}

type Act = (request: BunHttpRequest, response: BunHttpResponse) => unknown;

describe('What code for Node reads from a request and a response', () => {
  let app: NestBunApplication;

  beforeEach(async () => {
    app = await NestFactory.create<NestBunApplication>(EmptyModule, new BunAdapter(), {
      logger: false,
    });
  });

  afterEach(async () => {
    await app.close();
  });

  const start = async (act: Act): Promise<string> => {
    app.use('/act', act);
    await app.listen(0, Loopback.host);

    return `${await app.getUrl()}/act`;
  };

  it('has the version and the headers in every form', () => {
    // When
    const sut = TestingRequest.create(undefined, { 'X-One': '1', accept: 'a/b' });

    // Then
    expect(sut.httpVersion).toBe('1.1');
    expect([sut.httpVersionMajor, sut.httpVersionMinor]).toEqual([1, 1]);
    expect(sut.rawHeaders.toSorted()).toEqual(['1', 'a/b', 'accept', 'x-one']);
    expect(sut.headersDistinct).toEqual({ accept: ['a/b'], 'x-one': ['1'] });
    expect(sut.trailers).toEqual({});
  });

  it('takes the calls of long answers on the socket', async () => {
    // Given
    const url = await start(({ socket }, response) => {
      socket.setNoDelay(true).setKeepAlive(true).setTimeout(0);
      response.send('ok');
    });

    // When / Then
    expect(await (await fetch(url)).text()).toBe('ok');
  });

  it('calls back once the time of the socket is over', async () => {
    // Given
    const url = await start(({ socket }, response) => {
      socket.setTimeout(20, () => response.status(HttpStatus.GATEWAY_TIMEOUT).end());
    });

    // When / Then
    expect((await fetch(url)).status).toBe(HttpStatus.GATEWAY_TIMEOUT);
  });

  it('cuts the connection with socket.destroy()', async () => {
    // Given
    const url = await start(({ socket }) => socket.destroy());

    // When / Then
    expect(await fetch(url).catch(() => 'cut')).toBe('cut');
  });

  it('gives all headers of the answer, and takes several at once', () => {
    // Given
    const { res: sut } = TestingRequest.create();

    const cookies = new Headers([
      ['set-cookie', 'a=1'],
      ['set-cookie', 'b=2'],
    ]);

    // When
    sut.setHeaders(new Map([['X-One', '1']])).setHeaders(cookies);

    // Then
    expect(sut.getHeaders()).toEqual({ 'x-one': '1', 'set-cookie': ['a=1', 'b=2'] });
  });

  it('leaves early hints out, and says that it has no trailers', async () => {
    // Given
    const { res: sut } = TestingRequest.create();

    // When
    await new Promise<void>((resolve) => {
      sut.writeEarlyHints({ link: '</a.css>; rel=preload' }, resolve);
    });

    // Then
    expect(() => sut.addTrailers({ 'x-sum': '1' })).toThrow('response.addTrailers()');
  });

  it.each([
    ['an Uint16Array', new Uint16Array([24_930, 25_444])],
    ['a DataView', new DataView(new TextEncoder().encode('badc').buffer)],
    ['an ArrayBuffer', new TextEncoder().encode('badc').buffer],
  ])('gives middleware that replaced end() the bytes of %s', async (_name, body) => {
    // Given
    const seen: unknown[] = [];

    const url = await start((_request, response) => {
      const end = response.end.bind(response);

      response.end = (chunk: Uint8Array): BunHttpResponse => {
        seen.push(Buffer.from(chunk).toString());

        return end(chunk);
      };

      response.send(body);
    });

    // When
    const text = await (await fetch(url)).text();

    // Then
    expect([text, seen]).toEqual(['badc', ['badc']]);
  });

  it('sends shared memory as bytes', async () => {
    // Given
    const shared = new SharedArrayBuffer(2);

    new Uint8Array(shared).set([111, 107]);

    const url = await start((_request, response) => response.send(shared));

    // When / Then
    expect(await (await fetch(url)).text()).toBe('ok');
  });

  it.each([
    ['entity.parse.failed', { 'content-type': 'application/json' }, '{'],
    ['entity.too.large', { 'content-type': 'application/json' }, `["${'x'.repeat(2e5)}"]`],
    ['encoding.unsupported', { 'content-type': 'application/json', 'content-encoding': 'x' }, '{}'],
    ['charset.unsupported', { 'content-type': 'application/json; charset=x' }, '{}'],
  ])('names a refused body "%s" to error middleware', async (type, headers, body) => {
    // Given
    app.useBodyParser('json');

    app.use(
      (error: { type?: string }, _request: unknown, response: BunHttpResponse, _next: unknown) =>
        response.status(HttpStatus.OK).send(error.type),
    );

    const url = await start(() => undefined);

    // When
    const sut = await fetch(url, { method: 'POST', headers, body });

    // Then
    expect(await sut.text()).toBe(type);
  });
});
