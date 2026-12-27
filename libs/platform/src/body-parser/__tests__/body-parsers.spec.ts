import { HttpStatus } from '@nestjs/common';

import type { BunHttpRequest } from '../../adapters/bun-http-request.ts';
import { InvalidAdapterOptionError } from '../../errors/invalid-adapter-option.error.ts';
import { UnknownOptionError } from '../../errors/unknown-option.error.ts';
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
    sut.add('json', {}, false);
    sut.add('text', {}, false);
    sut.add('raw', {}, false);

    // When / Then: the same type twice in a row, then others in between
    expect(await sut.read(post('application/json', '[1]'))).toEqual([1]);
    expect(await sut.read(post('application/json', '[2]'))).toEqual([2]);
    expect(await sut.read(post('text/plain', '[3]'))).toBe('[3]');
    expect(sut.read(post('image/png', '[4]'))).toBeNull();
    expect(sut.read(post('image/png', '[5]'))).toBeNull();
    expect(await sut.read(post('application/octet-stream', '[6]'))).toEqual(Buffer.from('[6]'));
    expect(await sut.read(post('application/json', '[7]'))).toEqual([7]);
  });

  it('refuses a bad charset every time', () => {
    // Given
    sut.add('json', {}, false);

    const send = (): unknown => sut.read(post('application/json; charset=latin1', '[1]'));

    // When / Then
    expect(send).toThrow('unsupported charset "LATIN1"');
    expect(send).toThrow('unsupported charset "LATIN1"');
  });

  it('sees a parser added after the first requests', async () => {
    // Given
    sut.add('json', {}, false);
    expect(sut.read(post('text/plain', 'a'))).toBeNull();

    // When
    sut.add('text', {}, false);

    // Then
    expect(await sut.read(post('text/plain', 'a'))).toBe('a');
  });

  it('gives a request to the first parser that takes it, with its limit', () => {
    // Given
    sut.add('json', { limit: 2 }, false);
    sut.add('json', { limit: '1mb' }, false);

    // When / Then
    expect(() => sut.read(post('application/json', '[10]'))).toThrow('request entity too large');

    // Larger than the limit, for a compressed body
    expect(sut.highestLimit).toBe(2 ** 20 * (9 / 8) + 2 ** 16);
  });

  it('asks a function about every request with a body', async () => {
    // Given
    sut.add('text', { type: (request) => request.headers['x-text'] === '1' }, false);

    const chosen = post(null, 'a');

    chosen.webRequest.headers.set('x-text', '1');

    // When / Then
    expect(await sut.read(chosen)).toBe('a');
    expect(sut.read(post(null, 'a'))).toBeNull();
  });

  it('asks the function every time, also with a parser without one after it', () => {
    // Given
    let calls = 0;

    const matchFirst = (): boolean => {
      calls++;

      return calls === 1;
    };

    sut.add('text', { type: matchFirst }, false);
    sut.add('json', {}, false);

    // When / Then: only the first request is the function's
    expect(sut.read(post('image/png', 'a'))).not.toBeNull();
    expect(sut.read(post('image/png', 'a'))).toBeNull();
  });

  it.each([
    ['text/plain; charset=utf16', {}],
    ['text/plain', { defaultCharset: 'utf16' }],
  ])('knows "utf16" as another name of "utf-16" (%s, %j)', async (type, options) => {
    // Given
    sut.add('text', options, false);

    const bigEndian = new Uint8Array([0, 0x68, 0, 0x69]);

    // When / Then
    expect(await sut.read(post(type, bigEndian))).toBe('hi');
  });

  it('takes a list of types', async () => {
    // Given
    sut.add('text', { type: ['text/csv', '+xml'] }, false);

    // When / Then
    expect(await sut.read(post('text/csv', 'a'))).toBe('a');
    expect(await sut.read(post('image/svg+xml', 'b'))).toBe('b');
    expect(sut.read(post('text/plain', 'c'))).toBeNull();
  });

  it.each([
    ['text/plain; charset=iso-8859-1', {}],
    ['text/plain', { defaultCharset: 'ISO-8859-1' }],
  ])('keeps the bytes 0x80 to 0x9f of latin1 as they are (%s, %j)', async (type, options) => {
    // Given: windows-1252 would read 0x80 as the euro sign
    sut.add('text', options, false);

    // When / Then
    expect(await sut.read(post(type, new Uint8Array([0x80, 0xe9])))).toBe('\u0080\u00e9');
  });

  it('answers 415 for a charset nobody knows', async () => {
    // Given
    sut.add('text', {}, false);

    // When / Then
    await expect(sut.read(post('text/plain; charset=x-unknown', 'a'))).rejects.toHaveProperty(
      'statusCode',
      HttpStatus.UNSUPPORTED_MEDIA_TYPE,
    );
  });

  it('keeps the bytes for rawBody, also when they do not parse', async () => {
    // Given
    sut.add('json', {}, true);

    const broken = post('application/json', '{"a":');

    // When
    await expect(sut.read(broken)).rejects.toHaveProperty('statusCode', HttpStatus.BAD_REQUEST);

    // Then
    expect(broken.rawBody).toEqual(Buffer.from('{"a":'));
  });

  it('refuses an unknown defaultCharset at startup', () => {
    expect(() => {
      sut.add('text', { defaultCharset: 'x-unknown' }, false);
    }).toThrow(InvalidAdapterOptionError);
  });

  it.each([
    ['json', { limit: 'much' }],
    ['raw', { type: 'nothing-known' }],
    ['json', { inflate: 'no' }],
    ['text', { defaultCharset: 'x-unknown' }],
    ['urlencoded', { parameterLimit: 0 }],
  ])('names the method whose option is wrong (%s, %j)', (type, options: object) => {
    const [name] = Object.keys(options);

    expect(() => {
      sut.add(type, options, false);
    }).toThrow(`Option "${name}" of useBodyParser() is invalid`);
  });

  it('keeps no bytes unless asked', async () => {
    // Given
    sut.add('json', {}, false);

    const request = post('application/json', '{}');

    // When
    await sut.read(request);

    // Then
    expect(request.rawBody).toBeUndefined();
  });

  it.each(['verify', 'onProtoPoisoning', 'onConstructorPoisoning'])(
    'refuses the option "%s" rather than ignore it',
    (name) => {
      expect(() => {
        sut.add('json', { [name]: true }, false);
      }).toThrow(UnsupportedFeatureError);
    },
  );

  it.each(['json', 'text', 'raw', 'urlencoded'])(
    'refuses an option the %s parser does not have',
    (type) => {
      const options: object = { limits: '1mb' };

      expect(() => {
        sut.add(type, options, false);
      }).toThrow(`useBodyParser('${type}') has no option "limits"`);
    },
  );

  it.each(['verify', 'limits'])(
    'takes "%s" that is undefined, as a config may leave it',
    (name) => {
      const options: object = { [name]: undefined };

      expect(() => {
        sut.add('json', options, false);
      }).not.toThrow();
    },
  );

  it('refuses the option of another parser', () => {
    const options: object = { strict: true };

    expect(() => {
      sut.add('text', options, false);
    }).toThrow(UnknownOptionError);
  });

  it.each([
    ['json', { parser: (): null => null }],
    ['urlencoded', { parser: 'qs' }],
  ])('refuses the form parser of %s: %p', (type, options: object) => {
    expect(() => {
      sut.add(type, options, false);
    }).toThrow('"parser"');
  });

  it('refuses a parser it does not have', () => {
    expect(() => {
      sut.add('multipart', {}, false);
    }).toThrow(UnsupportedFeatureError);
  });
});
