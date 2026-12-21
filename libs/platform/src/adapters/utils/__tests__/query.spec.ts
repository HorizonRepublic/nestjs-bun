import { parse as parseFastQuery } from 'fast-querystring';

import { QueryCorpus } from '../../../testing/query-corpus.ts';
import { QueryString } from '../query.ts';

describe('QueryString.parse', () => {
  it.each([
    ['', {}],
    ['q=abc&page=2', { q: 'abc', page: '2' }],
    ['a=1&a=2&a=3', { a: ['1', '2', '3'] }],
    ['q=caf%C3%A9&name=John+Doe', { q: 'caf\u00e9', name: 'John Doe' }],
    ['flag&empty=', { flag: '', empty: '' }],
    ['bad=%E0%A4%A', { bad: '%E0%A4%A' }],
  ])('parses %s', (input, expected) => {
    // When
    const sut = QueryString.parse(input);

    // Then
    expect({ ...sut }).toEqual(expected);
  });

  it('returns an object without a prototype, so keys such as __proto__ stay data', () => {
    // When
    const sut = QueryString.parse('__proto__=x&constructor=y');

    // Then
    expect(Object.getPrototypeOf(sut)).toBeNull();
    expect(sut['__proto__']).toBe('x');
  });

  // fast-querystring is what NodeAdapter uses, so it is the reference
  it.each(QueryCorpus.build())('parses %p as fast-querystring does', (input) => {
    // When
    const sut = QueryString.parse(input);

    // Then
    expect(Object.getPrototypeOf(sut)).toBeNull();
    expect(Object.entries(sut)).toEqual(Object.entries(parseFastQuery(input)));
  });
});
