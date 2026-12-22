import { HttpStatus } from '@nestjs/common';

import type { BunHttpRequest } from '../../adapters/bun-http-request.ts';
import { InvalidAdapterOptionError } from '../../errors/invalid-adapter-option.error.ts';
import { UnsupportedFeatureError } from '../../errors/unsupported-feature.error.ts';
import { TestingRequest } from '../../testing/testing-request.ts';
import { BodyParsers } from '../body-parsers.ts';

const post = (
  contentType: string | null,
  body: string | Uint8Array<ArrayBuffer>,
): BunHttpRequest => {
  const request = new Request('http://localhost/', {
    method: 'POST',
    body,
    headers: { 'content-length': String(Buffer.byteLength(body)) },
  });

  // Request adds a type of its own to a string body
  if (contentType === null) request.headers.delete('content-type');
  else request.headers.set('content-type', contentType);

  return TestingRequest.wrap(request);
};

describe('BodyParsers', () => {
  let sut: BodyParsers;

  beforeEach(() => {
    sut = new BodyParsers();
  });

  it('leaves every body alone without parsers', () => {
    expect(sut.read(post('application/json', '{}'))).toBeNull();
  });

  it('gives each request to the parser of its type, whatever came before', async () => {
    // Given
    sut.add('json', {});
    sut.add('text', {});

    // When / Then: the same type twice in a row, then others in between
    expect(await sut.read(post('application/json', '[1]'))).toEqual([1]);
    expect(await sut.read(post('application/json', '[2]'))).toEqual([2]);
    expect(await sut.read(post('text/plain', '[3]'))).toBe('[3]');
    expect(sut.read(post('image/png', '[4]'))).toBeNull();
    expect(sut.read(post('image/png', '[5]'))).toBeNull();
    expect(await sut.read(post('application/json', '[7]'))).toEqual([7]);
  });

  it('refuses a bad charset every time', () => {
    // Given
    sut.add('json', {});

    const send = (): unknown => sut.read(post('application/json; charset=latin1', '[1]'));

    // When / Then
    expect(send).toThrow('unsupported charset "LATIN1"');
    expect(send).toThrow('unsupported charset "LATIN1"');
  });

  it('sees a parser added after the first requests', async () => {
    // Given
    sut.add('json', {});
    expect(sut.read(post('text/plain', '[1]'))).toBeNull();

    // When
    sut.add('json', { type: 'text/plain' });

    // Then
    expect(await sut.read(post('text/plain', '[1]'))).toEqual([1]);
  });

  it('gives a request to the first parser that takes it, with its limit', () => {
    // Given
    sut.add('json', { limit: 2 });
    sut.add('json', { limit: '1mb' });

    // When / Then
    expect(() => sut.read(post('application/json', '[10]'))).toThrow('request entity too large');
    expect(sut.highestLimit).toBe(2 ** 20);
  });

  it('asks a function about every request with a body', async () => {
    // Given
    sut.add('json', { type: (request) => request.headers['x-text'] === '1' });

    const chosen = post(null, '[1]');

    chosen.webRequest.headers.set('x-text', '1');

    // When / Then
    expect(await sut.read(chosen)).toEqual([1]);
    expect(sut.read(post(null, '[1]'))).toBeNull();
  });

  it('asks the function every time, also with a parser without one after it', () => {
    // Given
    let calls = 0;

    const matchFirst = (): boolean => {
      calls++;

      return calls === 1;
    };

    sut.add('json', { type: matchFirst });
    sut.add('json', {});

    // When / Then: only the first request is the function's
    expect(sut.read(post('image/png', '[1]'))).not.toBeNull();
    expect(sut.read(post('image/png', '[1]'))).toBeNull();
  });

  it('answers 415 for a charset nobody knows', async () => {
    // Given
    sut.add('text', {});

    // When / Then
    await expect(sut.read(post('text/plain; charset=x-unknown', 'a'))).rejects.toHaveProperty(
      'statusCode',
      HttpStatus.UNSUPPORTED_MEDIA_TYPE,
    );
  });

  it('decodes a body without a charset with defaultCharset', async () => {
    // Given
    sut.add('text', { defaultCharset: 'ISO-8859-1' });

    // When / Then
    expect(await sut.read(post('text/plain', new Uint8Array([0xe9])))).toBe('\u00e9');
  });

  it('refuses an unknown defaultCharset at startup', () => {
    expect(() => {
      sut.add('text', { defaultCharset: 'x-unknown' });
    }).toThrow(InvalidAdapterOptionError);
  });

  it('takes a list of types', async () => {
    // Given
    sut.add('json', { type: ['text/csv', '+xml'] });

    // When / Then
    expect(await sut.read(post('text/csv', '[1]'))).toEqual([1]);
    expect(await sut.read(post('image/svg+xml', '[2]'))).toEqual([2]);
    expect(sut.read(post('text/plain', '[3]'))).toBeNull();
  });

  it.each(['inflate', 'verify', 'onProtoPoisoning', 'onConstructorPoisoning'])(
    'refuses the option "%s" rather than ignore it',
    (name) => {
      expect(() => {
        sut.add('json', { [name]: true });
      }).toThrow(UnsupportedFeatureError);
    },
  );

  it('refuses a parser it does not have', () => {
    expect(() => {
      sut.add('raw', {});
    }).toThrow(UnsupportedFeatureError);
  });
});
