import { HttpStatus } from '@nestjs/common';

import * as qs from 'qs';

import { InvalidAdapterOptionError } from '../../errors/invalid-adapter-option.error.ts';
import type { BunUrlencodedParserOptions } from '../../types/body-parser.ts';
import { UrlencodedBodyParser } from '../urlencoded-body-parser.ts';

const utf8 = 'utf-8';
const latin1 = 'iso-8859-1';

const parse = (text: string, options: BunUrlencodedParserOptions = {}, charset = utf8): unknown => {
  const sut = new UrlencodedBodyParser(options, false);

  return sut.parse(Buffer.from(text, charset === utf8 ? 'utf8' : 'latin1'), charset);
};

describe('UrlencodedBodyParser', () => {
  it.each([
    ['', {}],
    ['a=1&b=two+words&c=%C3%A9', { a: '1', b: 'two words', c: '\u00e9' }],
    ['tag=a&tag=b', { tag: ['a', 'b'] }],
    ['empty=&none', { empty: '', none: '' }],
    ['toString=1&constructor=2', { toString: '1', constructor: '2' }],
    ['user[name]=John', { 'user[name]': 'John' }],
  ])('parses %j flat', (text, expected) => {
    expect(parse(text)).toEqual(expected);
  });

  it('gives an object with the usual methods', () => {
    expect(Object.getPrototypeOf(parse('a=1'))).toBe(Object.prototype);
  });

  it.each(['__proto__=1', '%5F_proto__=1'])('refuses the key in %j', (text) => {
    expect(() => parse(text)).toThrow('Object contains forbidden prototype property');
  });

  it('gives the decoded text to the parser of the application', () => {
    expect(parse('user[name]=Jos%E9', { parser: (text) => qs.parse(text) }, latin1)).toEqual({
      user: { name: 'Jos\u00e9' },
    });
  });

  it('calls the parser of the application alone, and never for a form with too many fields', () => {
    // Given
    const parser = jest.fn(function read(this: unknown, text: string) {
      return [this, text];
    });

    const options = { parameterLimit: 1, parser };

    // When / Then
    expect(parse('a=1', options)).toEqual([undefined, 'a=1']);
    expect(() => parse('a=1&b=2', options)).toThrow('parameters');
    expect(parser).toHaveBeenCalledTimes(1);
  });

  it.each([undefined, (text: string): unknown => qs.parse(text)])(
    'takes parameterLimit fields and refuses one more (%p)',
    (parser) => {
      // Given
      const options = { parameterLimit: 2, ...(parser && { parser }) };

      // When / Then
      expect(parse('a=1&b=2', options)).toEqual({ a: '1', b: '2' });

      expect(() => parse('a=1&b=2&c=3', options)).toThrow(
        expect.objectContaining({ statusCode: HttpStatus.PAYLOAD_TOO_LARGE }),
      );
    },
  );

  it('reads bytes and escapes of iso-8859-1, also next to a stray "%"', () => {
    expect(parse('a=caf\u00e9&b=caf%E9&c=%25E9&d=%E9+100%', {}, latin1)).toEqual({
      a: 'caf\u00e9',
      b: 'caf\u00e9',
      c: '%E9',
      d: '\u00e9 100%',
    });
  });

  it.each([
    ['utf8=%E2%9C%93&a=caf%C3%A9', latin1],
    ['a=caf%E9&utf8=%26%2310003%3B', utf8],
    ['utf8=other&a=%C3%A9', utf8],
    ['a=1&utf8=%E2%9C%93&utf8=x', utf8],
    ['utf8=%E2%9C%93', utf8],
    ['a=1', latin1],
  ])('reads %j, sent as %s, by its sentinel as qs does', (text, charset) => {
    // Given
    const options = { charsetSentinel: true };

    // When
    const form = parse(text, options, charset);

    // Then
    expect(form).toEqual(
      qs.parse(text, { ...options, charset: charset === latin1 ? latin1 : utf8 }),
    );
  });

  it.each([
    'a=%26%239786%3B',
    'a=%26%2338%3Bb%26%2361%3Bc&d=1',
    '%26%239786%3B=1',
    'a=%26%23x263A%3B&b=%26amp%3B',
    'a=%26%2337%3B41',
    'a',
  ])('reads the entities of %j as qs does', (text) => {
    // Given
    const options = { interpretNumericEntities: true };

    // When
    const form = parse(text, options, latin1);

    // Then
    const expected = qs.parse(text, { ...options, charset: latin1 });

    expect(form).toEqual(expected);
  });

  it('reads an emoji, and leaves what is no character', () => {
    // Given
    const text = 'a=%26%23128512%3B&b=%26%2355357%3B&c=%26%239999999999%3B';

    // When
    const form = parse(text, { interpretNumericEntities: true }, latin1);

    // Then
    expect(form).toEqual({ a: '\u{1f600}', b: '&#55357;', c: '&#9999999999;' });
  });

  it('leaves entities alone in utf-8', () => {
    expect(parse('a=%26%239786%3B', { interpretNumericEntities: true })).toEqual({
      a: '&#9786;',
    });
  });

  it.each([
    { extended: true },
    { parameterLimit: 0 },
    { parameterLimit: Number.NaN },
    { defaultCharset: 'utf-16' },
  ])('refuses the option %j at startup', (options) => {
    expect(() => new UrlencodedBodyParser(options, false)).toThrow(InvalidAdapterOptionError);
  });

  it('refuses a charset other than utf-8 and iso-8859-1', () => {
    // Given
    const sut = new UrlencodedBodyParser({ defaultCharset: latin1 }, false);

    // When / Then
    expect(sut.readCharset('application/x-www-form-urlencoded')).toBe(latin1);

    expect(() => sut.readCharset('application/x-www-form-urlencoded; charset=utf-16')).toThrow(
      'unsupported charset "UTF-16"',
    );
  });
});
