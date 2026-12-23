import { InvalidOriginError } from '../../../errors/invalid-origin.error.ts';
import { TestingRequest } from '../../../testing/testing-request.ts';
import type { AllowedOrigins } from '../../../types/origin.ts';
import { OriginPolicy } from '../origin-policy.ts';

const app = 'https://app.example.com';

const allows = (origin: string, allowed?: AllowedOrigins, host = 'api.test'): Promise<boolean> =>
  new OriginPolicy(allowed).allows(TestingRequest.create('http://localhost/', { host, origin }));

describe('OriginPolicy', () => {
  it.each([
    ['https://api.test', 'api.test'],
    ['http://api.test', 'api.test'],
    ['https://api.test', 'api.test:443'],
    ['https://api.test', 'API.test'],
    ['http://api.test:5173', 'api.test:3000'],
    ['http://[::1]:3000', '[::1]:3000'],
  ])('lets a page of %s in on the host %s', async (origin, host) => {
    expect(await allows(origin, undefined, host)).toBe(true);
  });

  it.each([
    'https://evil.test',
    'https://api.test.evil.test',
    'https://sub.api.test',
    'https://api.test@evil.test',
    'ftp://api.test',
    'null',
    'api.test',
    '',
  ])('keeps a page of "%s" out', async (origin) => {
    expect(await allows(origin)).toBe(false);
  });

  it.each([
    ['https://pub.test', true, true],
    ['https://inner.test', true, false],
    ['https://pub.test', false, false],
    ['https://inner.test', false, true],
  ])('of %s, with trustProxy %p, gives %p', async (origin, trustProxy, expected) => {
    // Given
    const headers = { host: 'inner.test', 'x-forwarded-host': 'pub.test', origin };
    const request = new Request('http://localhost/', { headers });

    // Then
    expect(await new OriginPolicy().allows(TestingRequest.wrap(request, {}, trustProxy))).toBe(
      expected,
    );
  });

  it('lets clients without an origin in, as they are no browsers', async () => {
    // Given
    const sut = new OriginPolicy([app]);
    const request = TestingRequest.create('http://localhost/', { host: 'api.test' });

    // Then
    expect(await sut.allows(request)).toBe(true);
  });

  it.each<[string, AllowedOrigins]>([
    ['a text', app],
    ['a list', ['capacitor://localhost', app]],
    ['a pattern', /^https:\/\/\w+\.example\.com$/g],
    ['a function', (origin): boolean => origin === app],
    ['an async function', (origin): Promise<boolean> => Promise.resolve(origin === app)],
  ])('adds the origins of %s to its own host', async (_name, allowed) => {
    // Given
    const sut = new OriginPolicy(allowed);

    const ask = (origin: string): Promise<boolean> =>
      sut.allows(TestingRequest.create('http://localhost/', { host: 'api.test', origin }));

    // When
    const answers = [await ask(app), await ask(app), await ask('https://api.test')];

    // Then
    expect(answers).toEqual([true, true, true]);
    expect(await ask('https://evil.test')).toBe(false);
  });

  it('lets every page in with "*"', async () => {
    expect(await allows('null', '*')).toBe(true);
  });

  it('takes nothing but true from a function', async () => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what JavaScript code may pass
    const check = (() => 'yes') as unknown as AllowedOrigins;

    expect(await allows(app, check)).toBe(false);
  });

  it.each([
    'https://app.example.com/',
    'https://app.example.com:443',
    'https://App.example.com',
    'app.example.com',
    'https://*.example.com',
    'https://app.example.com:bad',
    'https://',
    'null',
    '',
  ])('refuses "%s", which no browser sends', (origin) => {
    expect(() => new OriginPolicy([origin])).toThrow(InvalidOriginError);
  });

  it('refuses "*" inside a list', () => {
    expect(() => new OriginPolicy([app, '*'])).toThrow(InvalidOriginError);
  });
});
