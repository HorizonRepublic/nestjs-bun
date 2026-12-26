import { TestingRequest } from '../../testing/testing-request.ts';

describe('BunHttpRequest', () => {
  it('exposes the method, route parameters and client address', () => {
    // When
    const sut = TestingRequest.create('http://localhost/users/1');

    // Then
    expect(sut.method).toBe('GET');
    expect(sut.params).toEqual({ id: '1' });
    expect(sut.ip).toBe('10.0.0.7');
  });

  it('exposes the path and query string without the origin as url and originalUrl', () => {
    // When
    const sut = TestingRequest.create('http://localhost:3000/users/1?q=abc');

    // Then
    expect(sut.url).toBe('/users/1?q=abc');
    expect(sut.originalUrl).toBe('/users/1?q=abc');
  });

  it('parses the query string', () => {
    // When
    const sut = TestingRequest.create('http://localhost/search?q=bun&page=2');

    // Then
    expect(sut.query).toEqual({ q: 'bun', page: '2' });
  });

  it('keeps every value of a repeated key, as NodeAdapter does', () => {
    // Given
    const sut = TestingRequest.create('http://localhost/search?tag=a&tag=b');

    // Then
    expect(sut.query).toEqual({ tag: ['a', 'b'] });
  });

  it('gives a plain empty object when the URL has no query, as NodeAdapter does', () => {
    // Given
    const sut = TestingRequest.create('http://localhost/users');

    // Then
    expect(sut.query).toEqual({});
    expect(Object.getPrototypeOf(sut.query)).toBe(Object.prototype);
  });

  it('gives one socket per request, as Nest keeps its listeners by it', () => {
    // Given
    const sut = TestingRequest.create('http://localhost/');

    // Then
    expect(sut.socket).toBe(sut.socket);
  });

  it('lets code replace the query', () => {
    // Given
    const sut = TestingRequest.create('http://localhost/search?q=a');

    // When
    sut.query = { q: 'b' };

    // Then
    expect(sut.query).toEqual({ q: 'b' });
  });

  it('exposes headers with lower-case names', () => {
    // When
    const sut = TestingRequest.create('http://localhost/', { 'X-Request-Id': 'abc' });

    // Then
    expect(sut.headers['x-request-id']).toBe('abc');
  });

  it.each([
    ['example.com:3000', 'example.com'],
    ['example.com', 'example.com'],
    ['[::1]:3000', '[::1]'],
    ['[::1]', '[::1]'],
  ])('reads the hostname from the Host header %s', (host, expected) => {
    expect(TestingRequest.create('http://localhost/', { host }).hostname).toBe(expected);
  });

  it('has no hostname without a Host header', () => {
    // Given
    const sut = TestingRequest.create('http://localhost/');

    sut.webRequest.headers.delete('host');

    // When / Then
    expect(sut.hostname).toBeUndefined();
  });

  it('links the request and its response', () => {
    // Given
    const sut = TestingRequest.create();

    // Then
    expect(sut.res.req).toBe(sut);
  });

  it('reads one header in any letter case', () => {
    // Given
    const sut = TestingRequest.create(undefined, { 'X-Request-Id': 'abc' });

    // Then
    expect(sut.get('x-request-ID')).toBe('abc');
    expect(sut.header('X-Request-Id')).toBe('abc');
    expect(sut.get('x-missing')).toBeUndefined();
    expect(sut.get('constructor')).toBeUndefined();
    expect(sut.get('not a name')).toBeUndefined();
  });

  it.each(['referer', 'Referrer'])('finds the referer header as %s', (name) => {
    // Given
    const sut = TestingRequest.create(undefined, { referer: 'http://example.com/' });

    // Then
    expect(sut.get(name)).toBe('http://example.com/');
  });

  it('sees a header that a guard changed', () => {
    // Given
    const sut = TestingRequest.create(undefined, { 'x-request-id': 'abc' });

    // When
    sut.headers['x-request-id'] = 'def';

    // Then
    expect(sut.get('X-Request-Id')).toBe('def');
  });

  it('gives Set-Cookie as a list, as NodeAdapter does', () => {
    // Given
    const sut = TestingRequest.create(undefined, { 'set-cookie': 'a=1' });

    // Then
    expect(sut.get('set-cookie')).toEqual(['a=1']);

    // The types know the usual spelling alone
    const listed: unknown = sut.get('Set-Cookie');

    expect(listed).toEqual(['a=1']);
  });

  it('skips an empty referrer header', () => {
    // Given
    const sut = TestingRequest.create(undefined, { referer: 'http://a/', referrer: '' });

    // Then
    expect(sut.get('referer')).toBe('http://a/');
  });

  it('prefers the referrer header, as Express does', () => {
    // Given
    const sut = TestingRequest.create(undefined, { referer: 'http://a/', referrer: 'http://b/' });

    // Then
    expect(sut.get('referer')).toBe('http://b/');
  });

  it.each([
    ['/users/1?q=a?b', '/users/1'],
    ['/%61dmin', '/admin'],
    ['/a%2Fb%3F', '/a%2Fb%3F'],
    ['/100%25', '/100%25'],
    ['/%ff?q=1', '/%ff'],
  ])('gives the path of %s as routes see it', (target, expected) => {
    expect(TestingRequest.create(`http://localhost${target}`).path).toBe(expected);
  });

  it.each([
    ['http', 'http', false],
    ['https', 'https', true],
    [null, 'http', false],
  ] as const)('reads the protocol %p of the server', (protocol, expected, isSecure) => {
    // Given
    const sut = TestingRequest.create(undefined, {}, { protocol });

    // Then
    expect(sut.protocol).toBe(expected);
    expect(sut.secure).toBe(isSecure);
  });

  it('lists no proxy addresses, as proxy headers are not trusted', () => {
    // Given
    const sut = TestingRequest.create(undefined, { 'x-forwarded-for': '1.2.3.4' });

    // Then
    expect(sut.ips).toEqual([]);
  });
});
