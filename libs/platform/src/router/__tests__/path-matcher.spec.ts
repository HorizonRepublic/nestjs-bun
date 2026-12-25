import { match } from 'path-to-regexp';

import { UnsupportedFeatureError } from '../../errors/unsupported-feature.error.ts';
import { PathCorpus } from '../../testing/path-corpus.ts';
import type { Route } from '../../types/router.ts';
import { PathMatcher } from '../path-matcher.ts';
import { RoutePath } from '../route-path.ts';
import { RouteTable } from '../route-table.ts';

interface Sample {
  readonly pattern: string;
  readonly route: Route;
  readonly matcher: PathMatcher;
  readonly mount: PathMatcher;
}

const createRoute = (pattern: string): Route => ({
  order: 0,
  methods: ['GET'],
  description: undefined,
  variants: RoutePath.expand(pattern),
  handler: () => undefined,
});

const paths = PathCorpus.buildRequestPaths().flatMap((path) => [
  path,
  `${path}/`,
  `${path}//`,
  path.replaceAll('u', '%75'),
  path.replaceAll('/v', '//v'),
]);

// These also match "/users/", with nothing after the final "/"
const slashPatterns = [
  '/{*rest}',
  '/users/{*rest}',
  '/users/{:id}',
  '/:id/{*rest}',
  '/users{/}',
  '/users/',
  '/users/:id/',
];

// Leaves out the patterns no route can have either
const samples = [...PathCorpus.buildPatterns(), ...slashPatterns].flatMap((pattern): Sample[] => {
  try {
    return [
      {
        pattern,
        route: createRoute(pattern),
        matcher: new PathMatcher([pattern], false),
        mount: new PathMatcher([pattern], true),
      },
    ];
  } catch (error) {
    if (error instanceof UnsupportedFeatureError) return [];

    throw error;
  }
});

// The request paths of the corpus a route of its own serves
const listServed = ({ route }: Sample): string[] => {
  const table = new RouteTable();

  table.add(route.methods, route.variants, route.handler);

  return paths.filter((path) => {
    const found = table.lookup('GET', path);

    return found !== null && found !== RouteTable.paramTooLong;
  });
};

// What path-to-regexp takes for a middleware, but we do not
const findMissed = ({ pattern, matcher }: Sample): string[] => {
  const isTaken = match(pattern, { sensitive: true });

  // One that begins with "//" is a 404 before any middleware
  return paths
    .filter((path) => !path.startsWith('//'))
    .filter((path) => isTaken(path) !== false && matcher.match(path) === null)
    .map((path) => `${pattern} and ${path}`);
};

describe('PathMatcher', () => {
  it('has patterns to test', () => {
    expect(samples.length).toBeGreaterThan(300);
  });

  it('matches every request the route of the same path serves', () => {
    const missed = samples.flatMap((sample) =>
      listServed(sample)
        .filter((path) => sample.matcher.match(path) === null || sample.mount.match(path) === null)
        .map((path) => `${sample.pattern} misses ${path}`),
    );

    expect(missed).toEqual([]);
  });

  it('never calls two paths apart when one request matches both', () => {
    // Given
    const served = samples.map((sample) => new Set(listServed(sample)));

    const findWrong = (layer: Sample, matcher: PathMatcher): string[] => {
      const matched = paths.filter((path) => matcher.match(path) !== null);

      return samples
        .filter(({ route }) => !matcher.mayMeet(route))
        .filter((sample) => matched.some((path) => served[samples.indexOf(sample)]?.has(path)))
        .map(({ pattern }) => `${layer.pattern} and ${pattern}`);
    };

    // When
    const wrong = samples.flatMap((layer) =>
      findWrong(layer, layer.matcher).concat(findWrong(layer, layer.mount)),
    );

    // Then
    expect(wrong).toEqual([]);
  }, 60_000);

  it('misses no path that path-to-regexp takes for the same middleware', () => {
    expect(samples.flatMap(findMissed)).toEqual([]);
  }, 60_000);

  it.each(['/files/{*path}', '/files/*path', '/{*path}', '/users/:id'])(
    'mounts %s the same with a "/" at its end',
    (pattern) => {
      // Given
      const plain = new PathMatcher([pattern], true);
      const slashed = new PathMatcher([`${pattern}/`], true);
      const samplePaths = ['/files', '/files/', '/files//', '/files/x', '/files/x/y', '/users/1/a'];

      // Then
      expect(samplePaths.map((path) => slashed.match(path))).toEqual(
        samplePaths.map((path) => plain.match(path)),
      );
    },
  );

  it('tells static paths apart, so most middleware is never tried', () => {
    const sut = new PathMatcher(['/users/:id'], true);

    expect(sut.mayMeet(createRoute('/users/:name/posts'))).toBe(true);
    expect(sut.mayMeet(createRoute('/cats/:id'))).toBe(false);
    expect(sut.mayMeet(createRoute('/users'))).toBe(false);
  });

  it.each(['/users', '/users/:id', '/v{1}', '/users{/:id}'])(
    'covers the sub-paths of %s that path-to-regexp covers',
    (pattern) => {
      const expected = match(pattern, { end: false, sensitive: true });
      const sut = new PathMatcher([pattern], true);
      const plain = PathCorpus.buildRequestPaths();

      expect(plain.filter((path) => sut.match(path) !== null)).toEqual(
        plain.filter((path) => expected(path) !== false),
      );
    },
  );

  it('gives the parameters of its own path, without the rest of a sub-path', () => {
    const sut = new PathMatcher(['/users/:id'], true);

    expect({ ...sut.match('/users/7/posts/8')?.params }).toEqual({ id: '7' });
  });

  it('matches a parameter longer than any route accepts', () => {
    const sut = new PathMatcher(['/users/:id'], false);
    const id = 'x'.repeat(5000);

    expect({ ...sut.match(`/users/${id}`)?.params }).toEqual({ id });
  });

  it.each(['/a%2Fb', '/caf%C3%A9'])('refuses %s, as no request would match it', (path) => {
    expect(() => new PathMatcher([path], true)).toThrow(UnsupportedFeatureError);
  });

  it.each(['/', '%2F'])('takes %p for the quoted name of a parameter', (name) => {
    const sut = new PathMatcher([`/files/:"${name}"`], true);

    expect({ ...sut.match('/files/7/a') }).toEqual({ params: { [name]: '7' }, mountEnd: 8 });
    expect({ ...sut.match('/files/7') }).toEqual({ params: { [name]: '7' }, mountEnd: 8 });
  });

  // A route of "/:id" serves every one of these
  it.each([
    ['/:name@admin.com', '/bob%40admin.com', { name: 'bob' }],
    ['/:name@:host', '/bob%40evil.com', { name: 'bob', host: 'evil.com' }],
    ['/at@:user', '/at%40admin', { user: 'admin' }],
    ['/at@admin', '/at%40admin', {}],
    ['/at@admin/:id', '/at%40admin/7', { id: '7' }],
    ['/a%@x', '/a%25%40x', {}],
    ['/:a%;:b', '/1%25%3b2', { a: '1', b: '2' }],
    ['/:a.j@x', '/a.j%40x', { a: 'a' }],
    ['/:a;:b', '/1%3b2', { a: '1', b: '2' }],
  ])('runs middleware of %s for %s', (pattern, path, params) => {
    const match = new PathMatcher([pattern], false).match(path);

    expect(match).not.toBeNull();
    expect({ ...match?.params }).toEqual(params);
  });

  it('gives an optional parameter the first segment that fits, as path-to-regexp does', () => {
    const sut = new PathMatcher(['{/:tenant}/users'], true);

    expect({ ...sut.match('/users/users/7')?.params }).toEqual({ tenant: 'users' });
  });

  it.each([false, true])('leaves "/files" out of "/files/{*path}", sub-paths: %p', (isMount) => {
    const sut = new PathMatcher(['/files/{*path}'], isMount);

    expect(sut.match('/files')).toBeNull();
    expect(sut.match('/files/')).not.toBeNull();
    expect(sut.match('/files/a')).not.toBeNull();
  });

  it('refuses a path with more optional groups than routes may have', () => {
    expect(() => new PathMatcher(['{/a}{/b}{/c}{/d}{/e}{/f}{/g}'], false)).toThrow(
      UnsupportedFeatureError,
    );
  });
});
