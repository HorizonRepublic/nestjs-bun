import type { ClientAddressLookup } from '../../types/request.ts';
import { BunHttpRequest } from '../bun-http-request.ts';
import { QueryString } from '../utils/query.ts';

const givenRequest = (url: string, headers: Record<string, string> = {}): BunHttpRequest => {
  const server: ClientAddressLookup = {
    requestIP: (): Bun.SocketAddress => ({ address: '10.0.0.7', family: 'IPv4', port: 5000 }),
  };

  return new BunHttpRequest(new Request(url, { headers }), { id: '1' }, server, (query) =>
    QueryString.parseRequestQuery(query),
  );
};

describe('BunHttpRequest', () => {
  it('exposes the method, route parameters and client address', () => {
    // When
    const sut = givenRequest('http://localhost/users/1');

    // Then
    expect(sut.method).toBe('GET');
    expect(sut.params).toEqual({ id: '1' });
    expect(sut.ip).toBe('10.0.0.7');
  });

  it('exposes the path and query string without the origin as url and originalUrl', () => {
    // When
    const sut = givenRequest('http://localhost:3000/users/1?q=abc');

    // Then
    expect(sut.url).toBe('/users/1?q=abc');
    expect(sut.originalUrl).toBe('/users/1?q=abc');
  });

  it('parses the query string', () => {
    // When
    const sut = givenRequest('http://localhost/search?q=bun&page=2');

    // Then
    expect(sut.query).toEqual({ q: 'bun', page: '2' });
  });

  it('keeps every value of a repeated key, as NodeAdapter does', () => {
    // Given
    const sut = givenRequest('http://localhost/search?tag=a&tag=b');

    // Then
    expect(sut.query).toEqual({ tag: ['a', 'b'] });
  });

  it('gives a plain empty object when the URL has no query, as NodeAdapter does', () => {
    // Given
    const sut = givenRequest('http://localhost/users');

    // Then
    expect(sut.query).toEqual({});
    expect(Object.getPrototypeOf(sut.query)).toBe(Object.prototype);
  });

  it('parses the query with the built-in parser when no parser is given', () => {
    // Given
    const server = { requestIP: (): null => null };
    const sut = new BunHttpRequest(new Request('http://localhost/?a=1&a=2'), {}, server);

    // Then
    expect(sut.query).toEqual({ a: ['1', '2'] });
  });

  it('lets code replace the query', () => {
    // Given
    const sut = givenRequest('http://localhost/search?q=a');

    // When
    sut.query = { q: 'b' };

    // Then
    expect(sut.query).toEqual({ q: 'b' });
  });

  it('exposes headers with lower-case names', () => {
    // When
    const sut = givenRequest('http://localhost/', { 'X-Request-Id': 'abc' });

    // Then
    expect(sut.headers['x-request-id']).toBe('abc');
  });

  it.each([
    ['example.com:3000', 'example.com'],
    ['example.com', 'example.com'],
    ['[::1]:3000', '[::1]'],
    ['[::1]', '[::1]'],
  ])('reads the hostname from the Host header %s', (host, expected) => {
    expect(givenRequest('http://localhost/', { host }).hostname).toBe(expected);
  });

  it('has no hostname without a Host header', () => {
    // Given
    const sut = givenRequest('http://localhost/');

    sut.webRequest.headers.delete('host');

    // When / Then
    expect(sut.hostname).toBeUndefined();
  });
});
