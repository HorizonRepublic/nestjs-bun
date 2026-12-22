import { ContentType } from '../content-type.ts';

describe('ContentType', () => {
  it.each([
    ['application/json', 'application/json'],
    ['Application/JSON ; charset=utf-8', 'application/json'],
    ['', ''],
    ['application/json, text/plain', 'application/json'],
  ])('reads the media type of "%s"', (header, expected) => {
    expect(ContentType.readMediaType(header)).toBe(expected);
  });

  it.each([
    ['text/plain', undefined],
    ['text/plain; charset=UTF-8', 'utf-8'],
    ['text/plain; CHARSET = iso-8859-1 ;', 'iso-8859-1'],
    ['text/plain; charset="utf-8"', 'utf-8'],
    [String.raw`text/plain; charset="utf\-8"`, 'utf-8'],
    ['text/plain; charset=iso-8859-1; charset=utf-8', 'iso-8859-1'],
    ['text/plain; a; b; charset=utf-8', 'utf-8'],
    ['text/plain; x="; charset=utf-16"; charset=utf-8', 'utf-8'],
    [String.raw`text/plain; x="\"; charset=utf-16"; charset=utf-8`, 'utf-8'],
    ['text/plain; x="; charset=utf-16', undefined],
    ['text/plain; charset=', undefined],
    ['text/plain; charset=utf-8, text/plain; charset=utf-16', 'utf-8'],
    ['text/plain, text/plain; charset=utf-16', undefined],
    ['text/plain; x="a,b"; charset=utf-8, text/html', 'utf-8'],
  ])('reads the charset of "%s"', (header, expected) => {
    expect(ContentType.readCharset(header)).toBe(expected);
  });
});
