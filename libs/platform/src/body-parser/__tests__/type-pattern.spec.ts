import { InvalidAdapterOptionError } from '../../errors/invalid-adapter-option.error.ts';
import { TypePattern } from '../type-pattern.ts';

describe('TypePattern', () => {
  it.each([
    ['text/csv', 'text/csv', true],
    ['Text/CSV', 'text/csv', true],
    ['text/csv', 'text/csvx', false],
    ['text/*', 'text/csv', true],
    ['text/*', 'image/png', false],
    ['*/*', 'image/png', true],
    ['*/*', '', false],
    ['*/*', 'application/json foo', false],
    ['text/*', 'text/* charset=utf-8', false],
    ['text/*', 'text/*', false],
    ['+json', 'a/b/c+json', false],
    ['+json', 'application/vnd.api+json', true],
    ['+json', 'application/json', false],
    ['application/*+json', 'text/x+json', false],
    ['json', 'application/json', true],
    ['bin', 'application/octet-stream', true],
    ['urlencoded', 'application/x-www-form-urlencoded', true],
    ['multipart', 'multipart/form-data', true],
  ])('%s against %j gives %p', (type, mediaType, expected) => {
    expect(TypePattern.matches(TypePattern.normalize(type), mediaType)).toBe(expected);
  });

  // An unknown extension would otherwise stand for every binary body
  it.each(['', 'no-such-extension', 7, null])('refuses %j', (type) => {
    expect(() => TypePattern.normalize(type)).toThrow(InvalidAdapterOptionError);
  });
});
