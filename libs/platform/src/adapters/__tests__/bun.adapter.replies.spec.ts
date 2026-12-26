import { HttpStatus } from '@nestjs/common';

import { TestingRequest } from '../../testing/testing-request.ts';
import { BunAdapter } from '../bun.adapter.ts';

const html = 'text/html';
const jsonType = 'application/json; charset=utf-8';

// What a client gets when Nest replies after the handler set a content type of its own
const reply = async (body: unknown, status?: number, contentType?: string): Promise<Response> => {
  const response = TestingRequest.create().res;

  if (contentType !== undefined) response.setHeader('content-type', contentType);

  new BunAdapter().reply(response, body, status);

  return response.takeResult();
};

describe('BunAdapter replies', () => {
  it('sends an error as JSON even when the handler had set text/html', async () => {
    // When
    const sut = await reply({ message: '<script>' }, HttpStatus.BAD_REQUEST, html);

    // Then: as text/html the browser would run the message
    expect(sut.headers.get('content-type')).toBe(jsonType);
    expect(await sut.json()).toEqual({ message: '<script>' });
  });

  it.each([
    ['application/problem+json', { title: 'x' }, HttpStatus.BAD_REQUEST],
    [html, { title: 'x' }, HttpStatus.OK],
    [html, new Uint8Array(1), HttpStatus.BAD_REQUEST],
  ])('keeps the content type %s of %j with status %d', async (contentType, body, status) => {
    const sut = await reply(body, status, contentType);

    expect(sut.headers.get('content-type')).toStartWith(contentType);
  });

  it('answers with the status instead of the fields of an Error', async () => {
    // Given
    const error = Object.assign(new Error('refused'), { config: { auth: 'secret' } });

    // When
    const sut = await reply(error, HttpStatus.BAD_GATEWAY);

    // Then
    expect(await sut.json()).toEqual({ statusCode: 502, message: 'Bad Gateway' });
  });

  it('sends an Error that a handler returned as JSON, whatever type the route has', async () => {
    // Given: @HttpCode(404) and @Header('Content-Type', 'text/html')
    const response = TestingRequest.create().res;

    response.status(HttpStatus.NOT_FOUND).setHeader('content-type', html);

    // When
    new BunAdapter().reply(response, new Error('secret'));

    // Then
    const sut = await response.takeResult();

    expect(sut.headers.get('content-type')).toBe(jsonType);
    expect(await sut.json()).toEqual({ statusCode: 404, message: 'Not Found' });
  });

  it('names a status it does not know "Error"', async () => {
    const sut = await reply(new Error('refused'), 599);

    expect(await sut.json()).toEqual({ statusCode: 599, message: 'Error' });
  });

  it.each([
    [html, 'text/html; charset=utf-8'],
    ['text/css; charset=latin1', 'text/css; charset=latin1'],
    ['TEXT/HTML;Charset=utf-8', 'TEXT/HTML;Charset=utf-8'],
    ['application/javascript', 'application/javascript; charset=utf-8'],
    ['application/xml', 'application/xml'],
    ['application/jsonp', 'application/jsonp'],
  ])('sends text of type %s as %s', async (contentType, expected) => {
    const sut = await reply('text', undefined, contentType);

    expect(sut.headers.get('content-type')).toBe(expected);
  });

  it.each([HttpStatus.NO_CONTENT, HttpStatus.RESET_CONTENT, HttpStatus.NOT_MODIFIED])(
    'sends neither body nor content type with status %d',
    async (status) => {
      // When
      const replies = await Promise.all([
        reply({ a: 1 }, status),
        reply('text', status, html),
        reply(null, status, html),
      ]);

      // Then
      for (const sut of replies) {
        expect(sut.status).toBe(status);
        expect(sut.body).toBeNull();
        expect(sut.headers.get('content-type')).toBeNull();
      }
    },
  );

  it.each([new Uint16Array([1, 2]), new Float32Array(1), new DataView(new ArrayBuffer(4))])(
    'sends the bytes of any array buffer view',
    async (view) => {
      // When
      const sut = await reply(view);

      // Then
      expect(sut.headers.get('content-type')).toBe('application/octet-stream');
      expect(await sut.bytes()).toEqual(new Uint8Array(view.buffer));
    },
  );

  it.each([
    ['/Київ', '/%D0%9A%D0%B8%D1%97%D0%B2'],
    ['/a b"<', '/a%20b%22%3C'],
    ['/a%20b?x=[1]&y=%2F', '/a%20b?x=[1]&y=%2F'],
    ['/100%', '/100%25'],
    ['/a\r\nset-cookie: x', '/a%0D%0Aset-cookie:%20x'],
    ['/\uD800', '/%EF%BF%BD'],
  ])('redirects to %j as %s', async (url, expected) => {
    // Given
    const response = TestingRequest.create().res;

    // When
    new BunAdapter().redirect(response, HttpStatus.FOUND, url);

    // Then
    const sut = await response.takeResult();

    expect(sut.status).toBe(HttpStatus.FOUND);
    expect(sut.headers.get('location')).toBe(expected);
  });

  it('sends an error-shaped object as JSON although the status is 200', async () => {
    const sut = await reply({ statusCode: 400, message: '<script>' }, undefined, html);

    expect(sut.headers.get('content-type')).toBe(jsonType);
  });

  it('keeps an Error returned with a success status as it is', async () => {
    const sut = await reply(Object.assign(new Error('note'), { id: 1 }));

    expect(await sut.json()).toEqual({ id: 1 });
  });

  it.each([
    [null, '', null],
    [undefined, '', null],
    [false, 'false', 'text/plain; charset=utf-8'],
    [10n, '10', 'text/plain; charset=utf-8'],
  ])('replies %p with the body %j', async (body, text, contentType) => {
    const sut = await reply(body);

    expect([await sut.text(), sut.headers.get('content-type')]).toEqual([text, contentType]);
  });

  it('adds no charset to bytes', async () => {
    const sut = await reply(new Uint8Array(1), undefined, 'text/plain');

    expect(sut.headers.get('content-type')).toBe('text/plain');
  });

  it('sends one Set-Cookie line per item of an array', async () => {
    // Given
    const response = TestingRequest.create().res;
    const adapter = new BunAdapter();

    // When
    adapter.setHeader(response, 'set-cookie', 'old=1');
    adapter.setHeader(response, 'set-cookie', ['a=1', 'b=2']);
    adapter.appendHeader(response, 'set-cookie', ['c=3']);
    adapter.end(response);

    // Then
    const sut = await response.takeResult();

    expect(sut.headers.getSetCookie()).toEqual(['a=1', 'b=2', 'c=3']);
    expect(sut.body).toBeNull();
  });

  it('ignores an empty reply after the handler sent one itself', async () => {
    // Given
    const response = TestingRequest.create().res.send('sent');

    // When
    new BunAdapter().reply(response, undefined);

    // Then
    expect(await (await response.takeResult()).text()).toBe('sent');
  });

  it('takes a file extension as a content type, as @Header() may give one', () => {
    // Given
    const sut = new BunAdapter();
    const { res: response } = TestingRequest.create();

    // When
    sut.setHeader(response, 'Content-Type', 'html');

    // Then
    expect(sut.getHeader(response, 'content-type')).toBe('text/html; charset=utf-8');
  });

  it('replaces a header set twice', () => {
    // Given
    const sut = new BunAdapter();
    const response = TestingRequest.create().res;

    // When
    sut.setHeader(response, 'x-one', '1');
    sut.setHeader(response, 'x-one', '2');

    // Then
    expect(sut.getHeader(response, 'x-one')).toBe('2');
  });

  it('knows whether a response was sent', () => {
    // Given
    const sut = new BunAdapter();
    const response = TestingRequest.create().res;

    // When / Then
    expect(sut.isHeadersSent(response)).toBe(false);
    sut.end(response);
    expect(sut.isHeadersSent(response)).toBe(true);
  });
});
