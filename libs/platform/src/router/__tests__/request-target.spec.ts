import { MalformedPathError } from '../../errors/malformed-path.error.ts';
import { RequestTarget } from '../request-target.ts';

describe('RequestTarget', () => {
  it.each([
    ['http://h.test/', '/', '/'],
    ['http://h/a/b', '/a/b', '/a/b'],
    ['https://h.test:3000/a?b=/c?d', '/a?b=/c?d', '/a'],
    ['http://[::1]:3000/a', '/a', '/a'],
    ['http://h.test//a', '//a', '//a'],
    ['http://h.test/?', '/?', '/'],
    ['/no-host?a=1', '/no-host?a=1', '/no-host'],
    ['//a', '//a', '//a'],
  ])('takes %s apart', (url, text, path) => {
    // When
    const sut = RequestTarget.parse(url);

    // Then
    expect([sut.text, sut.path]).toEqual([text, path]);
  });

  it.each(['/a%20b', '/a?b=%zz', '/a%2Fb?c'])('takes %s for decodable', (target) => {
    expect(() => {
      RequestTarget.parse(`http://h.test${target}`).assertDecodable();
    }).not.toThrow();
  });

  it.each(['/a%', '/%zz', '/%ff?a', '/a#b', '/a?b#c'])('refuses %s', (target) => {
    expect(() => {
      RequestTarget.parse(`http://h.test${target}`).assertDecodable();
    }).toThrow(MalformedPathError);
  });
});
