import { HttpStatus } from '@nestjs/common';

import { InvalidHeaderValueError } from '../../errors/invalid-header-value.error.ts';
import { InvalidStatusCodeError } from '../../errors/invalid-status-code.error.ts';
import { ResponseAlreadySentError } from '../../errors/response-already-sent.error.ts';
import { UnsupportedFeatureError } from '../../errors/unsupported-feature.error.ts';
import { TestingRequest } from '../../testing/testing-request.ts';
import { BunHttpResponse } from '../bun-http-response.ts';

describe('BunHttpResponse', () => {
  let sut: BunHttpResponse;

  beforeEach(() => {
    sut = TestingRequest.create().res;
  });

  it('sends the status and headers it collected', async () => {
    // Given
    sut.statusCode = HttpStatus.CREATED;
    sut.setHeader('x-one', '1');
    sut.appendHeader('set-cookie', 'a=1');
    sut.appendHeader('set-cookie', 'b=2');

    // When
    sut.end();

    // Then
    const response = await sut.takeResult();

    expect(response.status).toBe(HttpStatus.CREATED);
    expect(response.headers.get('x-one')).toBe('1');
    expect(response.headers.getSetCookie()).toEqual(['a=1', 'b=2']);
  });

  it('reads and removes headers before the response is sent', () => {
    // Given
    sut.setHeader('x-one', '1');

    // When
    sut.removeHeader('x-one');

    // Then
    expect(sut.getHeader('x-one')).toBeUndefined();
  });

  it('removes a header that was never set, and one that many answers have', () => {
    // Given
    for (let time = 0; time < 200; time++) {
      TestingRequest.create().res.setHeader('x-frame-options', 'DENY');
    }

    sut.setHeader('x-frame-options', 'DENY');

    // When
    sut.removeHeader('X-Powered-By');
    sut.removeHeader('X-Frame-Options');

    const other = TestingRequest.create().res.setHeader('x-frame-options', 'DENY');

    // Then
    expect(sut.getHeaderNames()).toEqual([]);
    expect(other.getHeader('x-frame-options')).toBe('DENY');
  });

  it('brings back the headers it had when they were saved', () => {
    // Given
    sut.setHeader('x-one', '1').setHeader('vary', 'Origin');
    sut.appendHeader('set-cookie', ['a=1', 'b=2']);

    const restore = sut.saveHeaders();

    sut.setHeader('x-one', '2').setHeader('content-disposition', 'attachment');
    sut.appendHeader('set-cookie', 'c=3');
    sut.removeHeader('vary');

    // When
    restore();

    // Then
    expect(sut.getHeaderNames().toSorted()).toEqual(['set-cookie', 'vary', 'x-one']);
    expect(sut.getHeader('x-one')).toBe('1');
    expect(sut.getHeader('set-cookie')).toEqual(['a=1', 'b=2']);
  });

  it('brings back no header where there was none', () => {
    // Given
    const restore = sut.saveHeaders();

    sut.setHeader('x-one', '1');

    // When
    restore();

    // Then
    expect(sut.getHeaderNames()).toEqual([]);
  });

  it('answers 500 also when a library replaced its prototype', async () => {
    // Given
    const result = sut.takeResult();

    // When
    Object.setPrototypeOf(sut, { end: () => undefined });
    BunHttpResponse.abandon(sut);

    // Then
    expect((await result).status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
  });

  it('sends bytes as application/octet-stream', async () => {
    // When
    sut.send(new Uint8Array([1, 2, 3]));

    // Then
    const response = await sut.takeResult();

    expect(response.headers.get('content-type')).toBe('application/octet-stream');
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
  });

  it('keeps a content type set before a JSON reply', async () => {
    // Given
    sut.setHeader('content-type', 'application/problem+json');

    // When
    sut.json({ title: 'Oops' });

    // Then
    const response = await sut.takeResult();

    expect(response.headers.get('content-type')).toBe('application/problem+json');
    expect(await response.json()).toEqual({ title: 'Oops' });
  });

  it('hands the response to a caller that started waiting before it was sent', async () => {
    // Given
    const pending = sut.takeResult();

    // When
    sut.send('late');

    // Then
    expect(await (await pending).text()).toBe('late');
  });

  it('chains the status, headers and body as an exception filter does', async () => {
    // When
    sut
      .status(HttpStatus.CONFLICT)
      .set({ 'x-one': '1', 'x-two': 2 })
      .header('x-three', ['3', '4'])
      .append('x-one', '5')
      .json({ message: 'taken' });

    // Then
    const response = await sut.takeResult();

    expect(response.status).toBe(HttpStatus.CONFLICT);
    expect(response.headers.get('x-one')).toBe('1, 5');
    expect(response.headers.get('x-two')).toBe('2');
    expect(response.headers.get('x-three')).toBe('3, 4');
    expect(await response.json()).toEqual({ message: 'taken' });
  });

  it.each([
    ['text', 'text', 'text/plain; charset=utf-8'],
    [42, '42', 'application/json; charset=utf-8'],
    [true, 'true', 'application/json; charset=utf-8'],
    [10n, '10', 'text/plain; charset=utf-8'],
    [{ a: 1 }, '{"a":1}', 'application/json; charset=utf-8'],
    [{ pipe: 'steel' }, '{"pipe":"steel"}', 'application/json; charset=utf-8'],
    [new Uint8Array([97]).buffer, 'a', 'application/octet-stream'],
    [undefined, '', null],
    [null, '', null],
  ])('sends %p as the body %j', async (body, text, contentType) => {
    // When
    sut.send(body);

    // Then
    const response = await sut.takeResult();

    expect(await response.text()).toBe(text);
    expect(response.headers.get('content-type')).toBe(contentType);
  });

  it.each([
    [null, 'null'],
    ['text', '"text"'],
    [undefined, ''],
    [[{ at: new Date(0) }], '[{"at":"1970-01-01T00:00:00.000Z"}]'],
  ])('sends %p through json() as the body %j', async (value, text) => {
    // When
    sut.json(value);

    // Then
    const response = await sut.takeResult();

    expect(await response.text()).toBe(text);
    expect(response.headers.get('content-type')).toStartWith('application/json');
  });

  it.each([new Response('a'), { pipe: (): undefined => undefined }])(
    'refuses %p instead of sending its fields',
    (stream) => {
      expect(() => sut.send(stream)).toThrow(UnsupportedFeatureError);
    },
  );

  it.each([
    [Symbol('a'), 'Symbol(a)'],
    [Array.isArray, String(Array.isArray)],
  ])('sends %p as plain text, as NodeAdapter does', async (body, text) => {
    // When
    sut.send(body);

    // Then
    const response = await sut.takeResult();

    expect(await response.text()).toBe(text);
    expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
  });

  it('shows the headers it sent to code that runs after the reply', () => {
    // When
    sut.json({ id: 1 });

    // Then
    expect(sut.hasHeader('Content-Type')).toBe(true);
    expect(sut.get('Content-Type')).toStartWith('application/json');
    expect(sut.get('Set-Cookie')).toBeUndefined();
  });

  it('can still answer after a value that has no JSON form', async () => {
    // Given
    expect(() => sut.json({ id: 1n })).toThrow(TypeError);

    // When
    sut.status(HttpStatus.INTERNAL_SERVER_ERROR).json({ message: 'failed' });

    // Then
    const response = await sut.takeResult();

    expect(response.status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
  });

  it('sends nothing for a value whose toJSON() gives nothing, however often', async () => {
    // Given
    const value = { toJSON: (): undefined => undefined };

    // When
    const answers = await Promise.all(
      Array.from({ length: 100 }, async (_value, index) => {
        const { res } = TestingRequest.create();

        if (index > 0) res.setHeader('referrer-policy', 'no-referrer');

        const response = await res.json(value).takeResult();

        return `${response.status}:${await response.text()}`;
      }),
    );

    // Then
    expect(new Set(answers)).toEqual(new Set(['200:']));
  });

  it('asks a getter for toJSON() once, as JSON does', async () => {
    // Given
    let reads = 0;

    const value = Object.defineProperty({}, 'toJSON', {
      get: () => {
        reads += 1;

        return (): string => 'own';
      },
    });

    // When
    const response = await sut.json(value).takeResult();

    // Then
    expect([await response.text(), reads]).toEqual(['"own"', 1]);
  });

  it('sends the name of a status', async () => {
    // Given
    sut.type('html');

    // When
    sut.sendStatus(HttpStatus.NOT_FOUND);

    // Then
    const response = await sut.takeResult();

    expect(response.status).toBe(HttpStatus.NOT_FOUND);
    expect(await response.text()).toBe('Not Found');
    expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
  });

  it('sends the number of a status without a name', async () => {
    // When
    sut.sendStatus(599);

    // Then
    expect(await (await sut.takeResult()).text()).toBe('599');
  });

  it.each([
    ['html', 'text/html; charset=utf-8'],
    ['.json', 'application/json; charset=utf-8'],
    ['png', 'image/png'],
    ['no-such-extension', 'application/octet-stream'],
    ['text/css', 'text/css; charset=utf-8'],
    ['application/json-patch+json', 'application/json-patch+json'],
    ['text/css; charset=latin1', 'text/css; charset=latin1'],
  ])('turns the type %j into %j', (type, expected) => {
    expect(sut.type(type).get('Content-Type')).toBe(expected);
    expect(sut.set('Content-Type', type).get('content-type')).toBe(expected);
  });

  it('gives Set-Cookie lines as a list and no header as undefined', () => {
    // Given
    expect(sut.hasHeader('set-cookie')).toBe(false);
    expect(sut.setHeader('x-two', '2').getHeader('set-cookie')).toBeUndefined();

    // When
    sut.append('Set-Cookie', 'a=1').append('Set-Cookie', ['b=2']);

    // Then
    expect(sut.getHeader('Set-Cookie')).toEqual(['a=1', 'b=2']);
    expect(sut.hasHeader('Set-Cookie')).toBe(true);
    expect(sut.getHeader('x-one')).toBeUndefined();
  });

  it('keeps values for one request in locals', () => {
    // Given
    const other = TestingRequest.create().res;

    // When
    sut.locals['user'] = 'ann';

    // Then
    expect(sut.locals['user']).toBe('ann');
    expect(other.locals['user']).toBeUndefined();
    expect('constructor' in sut.locals).toBe(false);
  });

  it('lets code replace locals', () => {
    // When
    sut.locals = { user: 'bob' };

    // Then
    expect(sut.locals).toEqual({ user: 'bob' });
  });

  it('redirects with a 302 and a note for the client', async () => {
    // When
    sut.redirect('/a b');

    // Then
    const response = await sut.takeResult();

    expect(response.status).toBe(HttpStatus.FOUND);
    expect(response.headers.get('location')).toBe('/a%20b');
    expect(response.headers.get('vary')).toBe('Accept');
    expect(await response.text()).toBe('Found. Redirecting to /a%20b');
  });

  it('redirects without a body to a client that takes no text', async () => {
    // Given
    sut = TestingRequest.create(undefined, { accept: 'image/png' }).res;

    // When
    sut.redirect(HttpStatus.SEE_OTHER, '/next');

    // Then
    const response = await sut.takeResult();

    expect(response.status).toBe(HttpStatus.SEE_OTHER);
    expect(response.body).toBeNull();
  });

  it('replaces a content type set before a redirect', async () => {
    // When
    sut.type('png').redirect('/next');

    // Then
    const response = await sut.takeResult();

    expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
  });

  it.each([
    ['Origin', 'Origin, Accept'],
    ['origin, ACCEPT', 'origin, ACCEPT'],
    ['*', '*'],
  ])('adds Accept to the Vary header %j once', (vary, expected) => {
    // Given
    sut.setHeader('vary', vary);

    // When
    sut.redirect('/next');

    // Then
    expect(sut.getHeader('vary')).toBe(expected);
  });

  it('ignores end() after a reply', async () => {
    // Given
    sut.send('first');

    // When
    sut.end('second');

    // Then
    expect(sut.headersSent).toBe(true);
    expect(await (await sut.takeResult()).text()).toBe('first');
  });

  it.each([
    ['send', (): unknown => sut.send('second')],
    ['json', (): unknown => sut.json({})],
    [
      'redirect',
      (): unknown => {
        sut.redirect('/next');

        return undefined;
      },
    ],
    ['setHeader', (): unknown => sut.setHeader('x-one', '1')],
    ['appendHeader', (): unknown => sut.appendHeader('x-one', '1')],
    [
      'removeHeader',
      (): unknown => {
        sut.removeHeader('x-one');

        return undefined;
      },
    ],
  ])('refuses %s() after a reply and keeps the first one', async (_name, act) => {
    // Given
    sut.send('first');

    // When / Then
    expect(act).toThrow(ResponseAlreadySentError);
    expect(await (await sut.takeResult()).text()).toBe('first');
  });

  it('takes an empty header for none when it appends', () => {
    // Given
    sut.setHeader('x-one', '');

    // When / Then
    expect(sut.append('X-One', '2').getHeader('x-one')).toBe('2');
  });

  it('refuses a second reply after a JSON one', () => {
    // Given
    sut.json({ id: 1 });

    // When / Then
    expect(() => sut.send({ id: 2 })).toThrow(ResponseAlreadySentError);
  });

  it.each([undefined, null])('takes a send() of %p after the end, as NodeAdapter does', (body) => {
    // Given
    sut.json({ id: 1 });

    // When / Then
    expect(() => sut.send(body)).not.toThrow();
  });

  it.each(['a\tb', 'caf\u00e9'])('takes the header value %j, as Node does', (value) => {
    expect(sut.setHeader('x-one', value).getHeader('x-one')).toBe(value);
  });

  it.each(['a\u0001b', 'a\u007fb', 'a\r\nset-cookie: x=1', '\u0416'])(
    'refuses the header value %j without showing it',
    (value) => {
      // Given
      const error = new InvalidHeaderValueError('x-one');

      // When / Then
      expect(() => sut.setHeader('x-one', value)).toThrow(error);
      expect(() => sut.appendHeader('x-one', [value])).toThrow(error);
      expect(error.message).not.toContain(value);
    },
  );

  it.each([Number.NaN, 0, 101, 199, 600])('refuses the status %p', (statusCode) => {
    expect(() => sut.status(statusCode).json({})).toThrow(InvalidStatusCodeError);

    expect(() => {
      sut.redirect(statusCode, '/next');
    }).toThrow(InvalidStatusCodeError);
  });

  it('refuses an undefined status, which Bun would send as a 200', () => {
    // Given: what JavaScript code or an untyped error can pass
    const statusCode: number = JSON.parse('{}').status;

    // When
    sut.statusCode = statusCode;

    // Then
    expect(() => sut.json({})).toThrow(InvalidStatusCodeError);
    expect(sut.headersSent).toBe(false);
  });
});
