import assert from 'node:assert/strict';

import { MalformedPathError } from '../../errors/malformed-path.error.ts';
import { UnsupportedFeatureError } from '../../errors/unsupported-feature.error.ts';
import type { RouteHandler } from '../../types/route.ts';
import { RoutePath } from '../route-path.ts';
import { RouteTable } from '../route-table.ts';

// Vectors verified against platform-node 12.7.3's own route table
type Outcome = [route: number, params: Record<string, unknown>] | 'none' | 414;

// "ALL" stands for the methods these vectors use; BunAdapter.all() registers every one Nest names
const allMethods = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS'];

const buildTable = (
  routes: [method: string, path: string][],
): { table: RouteTable; handlers: RouteHandler[] } => {
  const table = new RouteTable();
  const handlers = routes.map((): RouteHandler => () => undefined);

  for (const [index, [method, path]] of routes.entries()) {
    const methods = method === 'ALL' ? allMethods : [method];

    table.add(methods, RoutePath.expand(path), handlers[index] ?? ((): undefined => undefined));
  }

  return { table, handlers };
};

// The route number, counted from 1, and the params of what a lookup found
const describeLookup = (routes: [string, string][], method: string, path: string): Outcome => {
  const { table, handlers } = buildTable(routes);
  const match = table.lookup(method, path);

  if (match === null) return 'none';

  if (match === RouteTable.paramTooLong) return 414;

  return [handlers.indexOf(match.handler) + 1, { ...match.params }];
};

describe('RouteTable.lookup', () => {
  const catchAll: [string, string][] = [
    ['GET', '/files/{*path}'],
    ['GET', '/files/public'],
    ['GET', '/files/:id'],
  ];

  it.each<[string, string, Outcome]>([
    ['/a/{:id/}', '/a', 'none'],
    ['/a/{:id/}', '/a/', [1, {}]],
    ['/a/{:id/}', '/a/b', 'none'],
    ['/a/{:id/}', '/a/b/', [1, { id: 'b' }]],
    ['/a/{b/}', '/a', 'none'],
    ['/a/{b/}', '/a/b/', [1, {}]],
    ['/a{/:id}/', '/a', [1, {}]],
    ['/a{/:id}/', '/a/b', [1, { id: 'b' }]],
  ])('asks for the final "/" that is part of a group: %s and %s', (route, path, expected) => {
    expect(describeLookup([['GET', route]], 'GET', path)).toEqual(expected);
  });

  it.each<[string, string, string, Outcome]>([
    ['/a/{:id/}', '/a/b', '/a/b/', [2, {}]],
    ['/a/{:id/}', '/a/b', '/a/b', [2, {}]],
    ['/a/{:id/}', '/a/b', '/a/c/', [1, { id: 'c' }]],
    ['/:x/{b/}', '/a/{*s}', '/a/b/', [2, { s: ['b', ''] }]],
    ['/a/:id', '/a/{b/}', '/a/b', [1, { id: 'b' }]],
    ['/a/{:id/}', '/a/:id', '/a/b/', [2, { id: 'b' }]],
    ['/a/{:id/}', '/a', '/a/', [2, {}]],
    ['/:x/{:y/}', '/a/{:id/}', '/a/b/', [1, { x: 'a', y: 'b' }]],
  ])('ranks %s and %s for %s as NodeAdapter does', (first, second, path, expected) => {
    expect(
      describeLookup(
        [
          ['GET', first],
          ['GET', second],
        ],
        'GET',
        path,
      ),
    ).toEqual(expected);
  });

  it.each<[string, string, Outcome]>([
    ['{/:lang}{/:page{.:format}}', '/about.html', [1, { lang: 'about.html' }]],
    [
      '{/:lang}{/:page{.:format}}',
      '/en/about.html',
      [1, { lang: 'en', page: 'about', format: 'html' }],
    ],
    ['/files{/:dir}{/:name.:ext}', '/files/a.json', [1, { dir: 'a.json' }]],
    ['/files{/:dir}{/:name.:ext}', '/files/b/a.json', [1, { dir: 'b', name: 'a', ext: 'json' }]],
    ['{/:one}{/a:two}', '/a%2db', [1, { one: 'a-b' }]],
    ['/:name{.:ext}', '/a.json', [1, { name: 'a', ext: 'json' }]],
    ['{/:lang}{/admin}{/:page{.:format}}', '/admin', [1, {}]],
  ])('gives the params of %s to the first group that takes %s', (route, path, expected) => {
    expect(describeLookup([['GET', route]], 'GET', path)).toEqual(expected);

    // Next to another route the same
    expect(
      describeLookup(
        [
          ['GET', route],
          ['GET', '/other/:x.:y/z'],
        ],
        'GET',
        path,
      ),
    ).toEqual(expected);
  });

  it.each<[string, Outcome]>([
    ['/files/public', [2, {}]],
    ['/files/public/', [2, {}]],
    ['/files/42', [3, { id: '42' }]],
    ['/files/42/', [3, { id: '42' }]],
    ['/files/a/b', [1, { path: ['a', 'b'] }]],
    ['/files/a/b/', [1, { path: ['a', 'b', ''] }]],
    ['/files', 'none'],
    ['/files/', [1, {}]],
    ['/files//x', [1, { path: ['', 'x'] }]],
    ['/files/a//b', [1, { path: ['a', '', 'b'] }]],
  ])('prefers static, then param, then wildcard on %s', (path, expected) => {
    expect(describeLookup(catchAll, 'GET', path)).toEqual(expected);
  });

  const shapes: [string, string][] = [
    ['GET', '/named/{*path}'],
    ['GET', '/optional/{:id}'],
    ['GET', '/files{.json}'],
    ['GET', '/users{/:id}/posts'],
    ['GET', '/wild/*splat'],
  ];

  it.each<[string, Outcome]>([
    ['/named', 'none'],
    ['/named/', [1, {}]],
    ['/named/a/b', [1, { path: ['a', 'b'] }]],
    ['/optional', 'none'],
    ['/optional/', [2, {}]],
    ['/optional/1', [2, { id: '1' }]],
    ['/optional/1/', [2, { id: '1' }]],
    ['/optional/1/2', 'none'],
    ['/files', [3, {}]],
    ['/files.json', [3, {}]],
    ['/files/', [3, {}]],
    ['/files.xml', 'none'],
    ['/users/posts', [4, {}]],
    ['/users/1/posts', [4, { id: '1' }]],
    ['/users//posts', 'none'],
    ['/wild/a%2Fb/c', [5, { splat: ['a/b', 'c'] }]],
    ['/wild', 'none'],
    ['/wild/', 'none'],
    ['/wild/a/', [5, { splat: ['a', ''] }]],
  ])('matches optional groups and wildcards on %s', (path, expected) => {
    expect(describeLookup(shapes, 'GET', path)).toEqual(expected);
  });

  const segments: [string, string][] = [
    ['GET', '/reports/:name.:ext'],
    ['GET', '/avatars/:user-avatar@2x.png'],
    ['GET', '/reports/:name.:ext.gz'],
    ['GET', '/reports/:name-:size.png'],
    ['GET', '/exports/:id.json'],
  ];

  it.each<[string, Outcome]>([
    ['/reports/report.en.json', [1, { name: 'report.en', ext: 'json' }]],
    ['/reports/report.json', [1, { name: 'report', ext: 'json' }]],
    ['/reports/.json', 'none'],
    ['/reports/report.', 'none'],
    ['/exports/.json', 'none'],
    ['/avatars/alice-avatar@2x.png', [2, { user: 'alice' }]],
    ['/reports/a.json.gz', [3, { name: 'a', ext: 'json' }]],
    ['/reports/a-10.png', [4, { name: 'a', size: '10' }]],
  ])('matches parameters inside a segment on %s', (path, expected) => {
    expect(describeLookup(segments, 'GET', path)).toEqual(expected);
  });

  const lengths: [string, string][] = [
    ['GET', '/items/:id'],
    ['GET', '/files/:id'],
    ['GET', '/files/{*path}'],
    ['GET', '/u/:name@:host'],
  ];

  it.each<[string, Outcome]>([
    [`/items/${'x'.repeat(100)}`, [1, { id: 'x'.repeat(100) }]],
    [`/items/${'x'.repeat(101)}`, 414],
    [`/files/${'x'.repeat(101)}`, [3, { path: ['x'.repeat(101)] }]],
    [`/nowhere/${'x'.repeat(101)}`, 'none'],
    [`/u/${'x'.repeat(101)}@h`, 414],
  ])('limits parameters to 100 characters on %s', (path, expected) => {
    expect(describeLookup(lengths, 'GET', path)).toEqual(expected);
  });

  it.each<[string, string, Outcome]>([
    ['GET', '/a/b/', [1, {}]],
    ['GET', '/', [3, {}]],
    ['GET', '/a//b', 'none'],
    ['GET', '/a//c', 'none'],
    ['GET', '/A/b', 'none'],
    ['HEAD', '/a/x/c', [2, { x: 'x' }]],
    ['POST', '/a/b', 'none'],
    ['GET', '*', 'none'],
  ])('matches %s %s by case, slashes and method', (method, path, expected) => {
    const routes: [string, string][] = [
      ['GET', '/a/b'],
      ['GET', '/a/:x/c'],
      ['GET', '/'],
    ];

    expect(describeLookup(routes, method, path)).toEqual(expected);
  });

  it.each<[string, Outcome]>([
    ['/p/a%2Fb', [1, { v: 'a/b' }]],
    ['/p/100%25', [1, { v: '100%' }]],
    ['/p/a%20b', [1, { v: 'a b' }]],
    ['/p/a+b', [1, { v: 'a+b' }]],
    ['/p/%252F', [1, { v: '%2F' }]],
  ])('decodes parameters once on %s', (path, expected) => {
    expect(describeLookup([['GET', '/p/:v']], 'GET', path)).toEqual(expected);
  });

  it.each<[string, Outcome]>([
    ['/u/me/1/edit', [1, { p: '1' }]],
    ['/u/me/1/view', [2, { id: 'me', p: '1' }]],
    ['/u/you/1/view', [2, { id: 'you', p: '1' }]],
  ])('backtracks from a static segment to a parameter on %s', (path, expected) => {
    const routes: [string, string][] = [
      ['GET', '/u/me/:p/edit'],
      ['GET', '/u/:id/:p/view'],
    ];

    expect(describeLookup(routes, 'GET', path)).toEqual(expected);
  });

  it.each<[string, Outcome]>([
    ['/s3/1', [4, { id: '1' }]],
    ['/s7/1/', [8, { id: '1' }]],
    ['/s8/1', 'none'],
    ['/s/1', 'none'],
  ])('finds one of many static siblings on %s', (path, expected) => {
    const siblings = Array.from({ length: 8 }, (_, index): [string, string] => [
      'GET',
      `/s${index}/:id`,
    ]);

    expect(describeLookup(siblings, 'GET', path)).toEqual(expected);
  });

  it('gives up on ambiguous routes in time linear in the routes', () => {
    // Given
    const levels = 24;
    const alternatives = ['x.y', ':a.:b', 'x.:e'];
    const budgetMs = 100;
    const sut = new RouteTable();

    // Each level offers a static, two in-segment and a param way on, and a POST wildcard
    for (let level = 0; level < levels; level++) {
      for (const [index, alternative] of alternatives.entries()) {
        const segments = Array.from({ length: levels }, (_, at) => `:p${at}`);

        segments[level] = alternative;

        const pattern = `/${segments.join('/')}`;

        sut.add(['GET'], RoutePath.expand(`${pattern}/end`), () => undefined);
        sut.add(['POST'], RoutePath.expand(`${pattern}/*rest${index}`), () => undefined);
      }
    }

    const path = `/${Array.from({ length: levels }, () => 'x.y').join('/')}/fail`;

    // When
    const started = performance.now();
    const match = sut.lookup('GET', path);
    const elapsedMs = performance.now() - started;

    // Then: each trie node is tried once, microseconds; retrying them would never end
    expect(match).toBeNull();
    expect(elapsedMs).toBeLessThan(budgetMs);
  });

  it('rejects a wildcard piece it cannot decode, as platform-node rejects the whole path', () => {
    const { table } = buildTable([['GET', '/files/*rest']]);

    expect(() => table.lookup('GET', '/files/%E0%A4%A/b')).toThrow(MalformedPathError);
  });

  it('rejects a too long parameter it cannot decode', () => {
    const { table } = buildTable([['GET', '/p/:v']]);

    expect(() => table.lookup('GET', `/p/${'x'.repeat(101)}%zz`)).toThrow(MalformedPathError);
  });

  it('rejects static text it cannot decode', () => {
    const { table } = buildTable([['GET', '/a/b']]);

    expect(() => table.lookup('GET', '/a/%zz')).toThrow(MalformedPathError);
  });

  it('rejects a parameter it cannot decode', () => {
    const { table } = buildTable([['GET', '/p/:v']]);

    expect(() => table.lookup('GET', '/p/%E0%A4%A')).toThrow(MalformedPathError);
  });

  it('rejects a parameter inside a segment it cannot decode', () => {
    const { table } = buildTable([['GET', '/reports/:name.:ext']]);

    expect(() => table.lookup('GET', '/reports/%E0%A4%A.json')).toThrow(MalformedPathError);
  });

  it.each<[string, Outcome]>([
    [`/u/${'%C3%A9'.repeat(100)}@h`, [1, { name: '\u00e9'.repeat(100), host: 'h' }]],
    [`/u/${'%C3%A9'.repeat(101)}@h`, 414],
  ])(
    'limits a parameter inside an encoded segment by its decoded length on %s',
    (path, expected) => {
      expect(describeLookup([['GET', '/u/:name@:host']], 'GET', path)).toEqual(expected);
    },
  );
});

// A handler registered after the table answered lookups
const laterHandler: RouteHandler = () => undefined;

describe('RouteTable.lookup on static runs and wide nodes', () => {
  const staticRun: [string, string][] = [
    ['GET', '/api/v1/admin/:key'],
    ['GET', '/api/v1/admin/settings'],
  ];

  it.each<[string, Outcome]>([
    ['/api/v1/admin/7', [1, { key: '7' }]],
    ['/api/v%31/admin/7', [1, { key: '7' }]],
    ['/api/v1/admin/settings', [2, {}]],
    ['/api/v1/admin/settings/', [2, {}]],
    ['/api/v1/admin', 'none'],
    ['/api/v1/adm', 'none'],
    ['/api/v1x/admin/7', 'none'],
    ['/api/v1/admin/a%2Fb', [1, { key: 'a/b' }]],
  ])('matches a run of single static segments on %s', (path, expected) => {
    expect(describeLookup(staticRun, 'GET', path)).toEqual(expected);
  });

  const wide: [string, string][] = Array.from({ length: 9 }, (_, index) => [
    'GET',
    `/w${index}/:id`,
  ]);

  it.each<[string, Outcome]>([
    ['/w5/1', [6, { id: '1' }]],
    ['/w%35/1', [6, { id: '1' }]],
    ['/w0/1', [1, { id: '1' }]],
    ['/w9/1', 'none'],
    ['/w/1', 'none'],
  ])('finds one of many static siblings on %s', (path, expected) => {
    expect(describeLookup(wide, 'GET', path)).toEqual(expected);
  });

  it('matches a route added after a lookup that broke a static run', () => {
    // Given
    const { table } = buildTable(staticRun);
    const before = table.lookup('GET', '/api/v1/admin/7');

    table.add(['GET'], RoutePath.expand('/api/v2'), laterHandler);

    // When
    const after = table.lookup('GET', '/api/v1/admin/7');
    const added = table.lookup('GET', '/api/v2');

    // Then
    expect(before).not.toBeNull();
    expect(after).toEqual(before);
    expect(added).toMatchObject({ handler: laterHandler, params: {} });
  });

  it('stores nothing of a route it refuses for one of its paths', () => {
    // Given
    const sut = new RouteTable();
    const refused = RoutePath.expand('/ok{/x}/:a{-}:b');

    expect(() => {
      sut.add(['GET'], refused, laterHandler);
    }).toThrow(UnsupportedFeatureError);

    // When
    const match = sut.lookup('GET', '/ok/x/1-2');

    // Then
    expect(match).toBeNull();
  });

  it('backtracks into a param added beside a run linked by an earlier lookup', () => {
    // Given
    const { table } = buildTable([['GET', '/r/a/b/:id/edit']]);

    table.lookup('GET', '/r/a/b/1/edit');
    table.add(['GET'], RoutePath.expand('/r/:p/b/:id/view'), laterHandler);

    // When
    const match = table.lookup('GET', '/r/a/b/1/view');

    // Then
    expect(match).toMatchObject({ handler: laterHandler, params: { p: 'a', id: '1' } });
  });

  it('finds each of more static siblings than the first hash table holds', () => {
    // Given
    const siblings = Array.from({ length: 40 }, (_, index): [string, string] => [
      'GET',
      `/w${index}/:id`,
    ]);

    // When
    const outcomes = siblings.map((_, index) => describeLookup(siblings, 'GET', `/w${index}/1`));

    // Then
    expect(outcomes).toEqual(siblings.map((_, index): Outcome => [index + 1, { id: '1' }]));
  });

  it('keeps every param of a segment that holds four', () => {
    expect(describeLookup([['GET', '/:a-:b-:c-:d']], 'GET', '/1-2-3-4')).toEqual([
      1,
      { a: '1', b: '2', c: '3', d: '4' },
    ]);
  });

  it('keeps a param named __proto__ as a plain value', () => {
    // Given
    const { table } = buildTable([['GET', '/p/:__proto__']]);

    // When
    const match = table.lookup('GET', '/p/1');

    // Then
    expect(match === null || typeof match === 'string' ? [] : Object.entries(match.params)).toEqual(
      [['__proto__', '1']],
    );
  });
});

describe('RouteTable.add', () => {
  it('registers many in-segment siblings in time linear in the routes', () => {
    // Given
    const siblings = 4000;
    const budgetMs = 500;
    const sut = new RouteTable();

    // When
    const started = performance.now();

    for (let index = 0; index < siblings; index++) {
      sut.add(['GET'], RoutePath.expand(`/m/:a-k${index}-:b`), () => undefined);
    }

    const elapsedMs = performance.now() - started;

    // Then: a search and a sort per sibling took seconds here
    expect(elapsedMs).toBeLessThan(budgetMs);
    expect(sut.lookup('GET', '/m/x-k7-y')).not.toBeNull();
  });

  it('rejects a wildcard next to text, which needs path-to-regexp', () => {
    // Given
    const sut = new RouteTable();

    // Then
    expect(() => {
      sut.add(['GET'], RoutePath.expand('/f/v-*rest'), () => undefined);
    }).toThrow(UnsupportedFeatureError);
  });
});

// The routes a request goes through when each handler calls next(), numbered from 1
const describeChain = (routes: [string, string][], method: string, path: string): Outcome[] => {
  const { table, handlers } = buildTable(routes);
  const match = table.lookup(method, path);

  if (match === null || match === RouteTable.paramTooLong) return [];

  return [match, ...table.listRest({ method }, path, match.entry)].map(({ handler, params }) => [
    handlers.indexOf(handler) + 1,
    { ...params },
  ]);
};

describe('RouteTable.listRest', () => {
  it.each<[string, [string, string][], string, string, Outcome[]]>([
    [
      'routes that differ only in param names, each with its own',
      [
        ['GET', '/users/:id'],
        ['GET', '/users/:name'],
      ],
      'GET',
      '/users/1',
      [
        [1, { id: '1' }],
        [2, { name: '1' }],
      ],
    ],
    [
      'the same route registered again, as a controller per host does',
      [
        ['GET', '/users/me'],
        ['GET', '/users/me'],
      ],
      'GET',
      '/users/me',
      [
        [1, {}],
        [2, {}],
      ],
    ],
    [
      'less specific routes in registration order',
      [
        ['GET', '/{*all}'],
        ['GET', '/users/:id'],
        ['GET', '/users/me'],
        ['GET', '/teams/:id'],
        ['POST', '/users/me'],
      ],
      'GET',
      '/users/me',
      [
        [3, {}],
        [1, { all: ['users', 'me'] }],
        [2, { id: 'me' }],
      ],
    ],
    [
      'the routes behind the same path before earlier, less specific ones',
      [
        ['GET', '/:kind/me'],
        ['GET', '/users/me'],
        ['ALL', '/users/me'],
      ],
      'GET',
      '/users/me',
      [
        [2, {}],
        [3, {}],
        [1, { kind: 'users' }],
      ],
    ],
    [
      'the GET route after the HEAD route that took HEAD from it',
      [
        ['GET', '/a'],
        ['HEAD', '/a'],
        ['ALL', '/a'],
      ],
      'HEAD',
      '/a',
      [
        [2, {}],
        [3, {}],
        [1, {}],
      ],
    ],
    [
      'the routes left after a wildcard route served its path without the wildcard',
      [
        ['GET', '/admin/{*path}'],
        ['GET', '/admin'],
        ['GET', '/:any'],
      ],
      'GET',
      '/admin/',
      [
        [1, {}],
        [2, {}],
        [3, { any: 'admin' }],
      ],
    ],
    [
      'a wildcard route behind a parameter, for a path that ends with "/"',
      [
        ['GET', '/:id'],
        ['GET', '/:name/{*rest}'],
      ],
      'GET',
      '/a/',
      [
        [1, { id: 'a' }],
        [2, { name: 'a' }],
      ],
    ],
    [
      'less specific routes in registration order, not in the order the path fits them',
      [
        ['GET', '/a/:id'],
        ['GET', '/{*all}'],
        ['GET', '/a/b'],
      ],
      'GET',
      '/a/b',
      [
        [3, {}],
        [1, { id: 'b' }],
        [2, { all: ['a', 'b'] }],
      ],
    ],
    [
      'the GET route of "/" after its HEAD route',
      [
        ['HEAD', '/'],
        ['GET', '/'],
      ],
      'HEAD',
      '/',
      [
        [1, {}],
        [2, {}],
      ],
    ],
    [
      'a route whose text the path has encoded',
      [
        ['GET', '/a/b'],
        ['GET', '/:x/b'],
        ['GET', '/a/:y'],
      ],
      'GET',
      '/%61/b',
      [
        [1, {}],
        [2, { x: 'a' }],
        [3, { y: 'b' }],
      ],
    ],
    [
      'no route whose param is too long',
      [
        ['GET', '/{*all}'],
        ['GET', '/:id'],
      ],
      'GET',
      `/${'x'.repeat(101)}`,
      [[1, { all: ['x'.repeat(101)] }]],
    ],
  ])('continues with %s', (_label, routes, method, path, expected) => {
    expect(describeChain(routes, method, path)).toEqual(expected);
  });
});

// In-segment siblings that rank equal keep the order they were registered in
describe('RouteTable on in-segment siblings', () => {
  it.each<[string, [string, string][], string, Outcome]>([
    [
      'the first of two with separators of one length',
      [
        ['GET', '/:p0.:p1'],
        ['GET', '/:p2@:p3'],
      ],
      '/a@a.b',
      [1, { p0: 'a@a', p1: 'b' }],
    ],
    [
      // NodeAdapter runs the first one registered here
      'the more specific one before the first one',
      [
        ['GET', '/:p0@:p1'],
        ['GET', '/:p0@a'],
      ],
      '/b@a',
      [2, { p0: 'b' }],
    ],
  ])('prefers %s', (_name, routes, path, expected) => {
    expect(describeLookup(routes, 'GET', path)).toEqual(expected);
  });
});

describe('RouteTable on paths a small slip would lose', () => {
  it.each<[string, [string, string][], string, string, Outcome]>([
    ['a longer first segment', [['GET', '/admin/{*path}']], 'GET', '/adminx', 'none'],
    [
      'the shorter form of a lone route',
      [['GET', '/files/:name{.:locale}.:ext']],
      'GET',
      '/files/logo.png',
      [1, { name: 'logo', ext: 'png' }],
    ],
    ['a route with a final "/"', [['GET', '/a/']], 'GET', '/a/', [1, {}]],
    ['a "%" sent beside an escape', [['GET', '/d/100%']], 'GET', '/d/%3100%25', [1, {}]],
    [
      'a HEAD route on the in-segment path of a GET one',
      [
        ['GET', '/x/:a.:b'],
        ['HEAD', '/x/:a.:b'],
      ],
      'HEAD',
      '/x/1.2',
      [2, { a: '1', b: '2' }],
    ],
  ])('tells %s', (_name, routes, method, path, expected) => {
    expect(describeLookup(routes, method, path)).toEqual(expected);
  });

  it('refuses text before a last wildcard, which would lose to a param it wins against', () => {
    expect(() => buildTable([['GET', '/a/v-*x']])).toThrow(UnsupportedFeatureError);
  });
});

describe('RouteTable params', () => {
  it.each(['/static', '/param/1', '/wild/a'])('inherit nothing on %s', (path) => {
    // Given
    const { table } = buildTable([
      ['GET', '/static'],
      ['GET', '/param/:id'],
      ['GET', '/wild/*rest'],
    ]);

    // When
    const match = table.lookup('GET', path);

    // Then: params[key] with a key of the client must not reach Object's methods
    expect(match).toHaveProperty('params');
    expect(Object.getPrototypeOf(Reflect.get(Object(match), 'params'))).toBeNull();
  });
});

// Cases a differential fuzzer found; each vector is platform-node 12.7.3's answer
describe('RouteTable parity with platform-node', () => {
  it.each<[string, [string, string][], string, string, Outcome]>([
    [
      'longer leading text of a segment first',
      [
        ['GET', '/files/:name.json'],
        ['GET', '/files/report-:id.json'],
      ],
      'GET',
      '/files/report-7.json',
      [2, { id: '7' }],
    ],
    [
      'leading text before a longer final one',
      [
        ['GET', '/img/:name.:ext'],
        ['GET', '/img/v:rest'],
      ],
      'GET',
      '/img/va.b',
      [2, { rest: 'a.b' }],
    ],
    [
      'non-ASCII text before an empty wildcard',
      [['GET', '/caf\u00e9/{*path}']],
      'GET',
      '/caf%C3%A9/',
      [1, {}],
    ],
    [
      'encoded text before an empty wildcard',
      [['GET', '/admin/{*path}']],
      'GET',
      '/%61dmin/',
      [1, {}],
    ],
    [
      'the fullest path of a route, also when another route shares its shorter one',
      [
        ['GET', '/files/:name.:ext/meta'],
        ['GET', '/files/:name{.:locale}.:ext'],
      ],
      'GET',
      '/files/logo.en.png',
      [2, { name: 'logo', locale: 'en', ext: 'png' }],
    ],
    [
      'an earlier wildcard route without its wildcard before a static path',
      [
        ['GET', '/:tenant/{*path}'],
        ['GET', '/health'],
      ],
      'GET',
      '/health/',
      [1, { tenant: 'health' }],
    ],
    [
      'the optional group of a wildcard route before its wildcard',
      [['GET', '/:a{/:b}/{*rest}']],
      'GET',
      '/1/2/',
      [1, { a: '1', b: '2' }],
    ],
    [
      'an empty segment before a final "/" with the wildcard',
      [['GET', '/:a/{*rest}']],
      'GET',
      '/a//',
      [1, { a: 'a', rest: ['', ''] }],
    ],
    [
      'a too long parameter before an empty wildcard',
      [['GET', '/:a/{*rest}']],
      'GET',
      `/${'x'.repeat(101)}/`,
      414,
    ],
    ['an optional "/" after a parameter', [['GET', '/:id{/}']], 'GET', '/5/', [1, { id: '5' }]],
    [
      'no 414 for a parameter in a segment of another method',
      [['POST', '/f/:name.:ext']],
      'GET',
      `/f/${'x'.repeat(101)}.y`,
      'none',
    ],
    [
      'a 414 to HEAD for the parameter of a GET route',
      [['GET', '/f/:id']],
      'HEAD',
      `/f/${'x'.repeat(101)}`,
      414,
    ],
    [
      'static text sent encoded',
      [
        ['GET', '/a/:x'],
        ['GET', '/a/b'],
      ],
      'GET',
      '/a/%62',
      [2, {}],
    ],
    [
      'non-ASCII text, which clients send encoded',
      [['GET', '/caf\u00e9']],
      'GET',
      '/caf%C3%A9',
      [1, {}],
    ],
    [
      'text after a parameter sent encoded',
      [['GET', '/avatars/:user-avatar@2x.png']],
      'GET',
      '/avatars/alice-avatar%402x.png',
      [1, { user: 'alice' }],
    ],
    [
      'a "%" of the route sent as "%25"',
      [['GET', '/discounts/100%']],
      'GET',
      '/discounts/100%25',
      [1, {}],
    ],
    [
      'a parameter limited by its decoded length',
      [['GET', '/items/:id']],
      'GET',
      `/items/${'%C3%A9'.repeat(20)}`,
      [1, { id: '\u00e9'.repeat(20) }],
    ],
    [
      'encoded slashes counted once each',
      [['GET', '/items/:id']],
      'GET',
      `/items/${'%2F'.repeat(100)}`,
      [1, { id: '/'.repeat(100) }],
    ],
    [
      'a too long parameter of a route for another method',
      [['POST', '/items/:id']],
      'GET',
      `/items/${'x'.repeat(101)}`,
      'none',
    ],
    [
      'an explicit HEAD route over the GET route registered before it',
      [
        ['GET', '/x'],
        ['HEAD', '/x'],
      ],
      'HEAD',
      '/x',
      [2, {}],
    ],
    [
      'an explicit HEAD route registered before the GET route',
      [
        ['HEAD', '/x/:a.:b'],
        ['GET', '/x/:a.:b'],
      ],
      'HEAD',
      '/x/a.b',
      [1, { a: 'a', b: 'b' }],
    ],
    [
      'the GET route over a later route for every method',
      [
        ['GET', '/z/:a.:b'],
        ['ALL', '/z/:a.:b'],
      ],
      'GET',
      '/z/a.b',
      [1, { a: 'a', b: 'b' }],
    ],
    [
      'a later route for every method on the methods still free',
      [
        ['GET', '/z/:a.:b'],
        ['ALL', '/z/:a.:b'],
      ],
      'POST',
      '/z/a.b',
      [2, { a: 'a', b: 'b' }],
    ],
    [
      'the GET route on HEAD over a later route for every method',
      [
        ['GET', '/z'],
        ['ALL', '/z'],
      ],
      'HEAD',
      '/z',
      [1, {}],
    ],
    [
      'a route for every method on HEAD over a later HEAD route',
      [
        ['ALL', '/z'],
        ['HEAD', '/z'],
      ],
      'HEAD',
      '/z',
      [1, {}],
    ],
    [
      'a route for every method on HEAD once a HEAD route follows the GET route',
      [
        ['GET', '/z'],
        ['ALL', '/z'],
        ['HEAD', '/z'],
      ],
      'HEAD',
      '/z',
      [2, {}],
    ],
    [
      'the first of two routes with the same shape',
      [
        ['GET', '{/:id}'],
        ['GET', '/:other'],
      ],
      'GET',
      '/x',
      [1, { id: 'x' }],
    ],
    [
      'an empty segment of the route only on an empty segment',
      [['GET', '/a//b']],
      'GET',
      '/a/x/b',
      'none',
    ],
    ['an empty segment of the route', [['GET', '/a//b']], 'GET', '/a//b', [1, {}]],
    [
      'an empty segment before a parameter inside a segment',
      [['GET', '/a//b/:c.:d']],
      'GET',
      '/a//b/c.d',
      [1, { c: 'c', d: 'd' }],
    ],
    [
      'an empty segment before a parameter inside a segment, not any segment',
      [['GET', '/a//b/:c.:d']],
      'GET',
      '/a/x/b/c.d',
      'none',
    ],
    [
      'a wildcard registered after the parameter route that takes its bare path',
      [
        ['GET', '/:name'],
        ['GET', '/a/{*rest}'],
      ],
      'GET',
      '/a/',
      [1, { name: 'a' }],
    ],
  ])('matches %s as platform-node does', (_label, routes, method, path, expected) => {
    expect(describeLookup(routes, method, path)).toEqual(expected);
  });

  it.each<[string, Outcome]>([
    ['/files/a.txt/bob@corp', [2, { n: 'a', e: 'txt', user: 'bob', host: 'corp' }]],
    ['/files/a.txt/bob', [1, { n: 'a', e: 'txt', id: 'bob' }]],
  ])('takes the more specific of two routes that share a segment on %s', (path, expected) => {
    const routes: [string, string][] = [
      ['GET', '/files/:n.:e/:id'],
      ['GET', '/files/:n.:e/:user@:host'],
    ];

    expect(describeLookup(routes, 'GET', path)).toEqual(expected);
  });

  it('keeps "%40" apart from "@" in static text, and for the routes next() reaches', () => {
    // Given
    const { table } = buildTable([
      ['GET', '/:id'],
      ['GET', '/at@admin'],
      ['GET', '/at@:user'],
    ]);

    // When
    const match = table.lookup('GET', '/at%40admin');

    // Then
    assert(match !== null && match !== RouteTable.paramTooLong);
    expect({ ...match.params }).toEqual({ id: 'at@admin' });
    expect([...table.listRest({ method: 'GET' }, '/at%40admin', match.entry)]).toEqual([]);
  });

  // "%40" is a value of the client, not the "@" of the route, or middleware of "/at@admin" is passed
  it.each<[string, [string, string][], string, Outcome]>([
    ['text before a param', [['GET', '/at@:user']], '/at%40admin', 'none'],
    ['text before a param', [['GET', '/at@:user']], '/at@%61dmin', [1, { user: 'admin' }]],
    ['text before a param', [['GET', '/a%:user']], '/a%25b', [1, { user: 'b' }]],
    ['text between params', [['GET', '/:user@:host']], '/a%40b', 'none'],
    ['text between params', [['GET', '/:user@:host']], '/a@b%40c', [1, { user: 'a', host: 'b@c' }]],
    [
      'text find-my-way takes',
      [['GET', '/:name.:ext']],
      '/a%2Eb%40c',
      [1, { name: 'a', ext: 'b@c' }],
    ],
  ])('takes no reserved escape for %s', (_name, routes, path, expected) => {
    expect(describeLookup(routes, 'GET', path)).toEqual(expected);
  });

  // The answers of platform-node 12.7.3 when text next to a param leaves it empty
  it.each<[string, [string, string][], string, Outcome]>([
    [
      'a param after text',
      [
        ['GET', '/p-:id'],
        ['GET', '/:x'],
      ],
      '/p-',
      'none',
    ],
    [
      'a param after text, over a wildcard',
      [
        ['GET', '/p-:id'],
        ['GET', '/*all'],
      ],
      '/p-',
      'none',
    ],
    [
      'a param before text',
      [
        ['GET', '/:name.png'],
        ['GET', '/:x'],
      ],
      '/.png',
      'none',
    ],
    [
      'the last of two params',
      [
        ['GET', '/:a-:b'],
        ['GET', '/:x'],
      ],
      '/a-',
      'none',
    ],
    [
      'an escaped segment',
      [
        ['GET', '/p-:id'],
        ['GET', '/:x'],
      ],
      '/%70-',
      'none',
    ],
    [
      'a param whose name comes again',
      [
        ['GET', '/:a{.:b}/:a'],
        ['GET', '/:x/:y'],
      ],
      '/.b/c',
      [1, { a: 'c' }],
    ],
    ['a param of an optional group', [['GET', '/:name{.:ext}']], '/.env', [1, { name: '.env' }]],
    [
      'a param before "~", which find-my-way cannot take',
      [
        ['GET', '/:a~:b'],
        ['GET', '/:x'],
      ],
      '/b~',
      [2, { x: 'b~' }],
    ],
  ])('answers for %s left empty', (_name, routes, path, expected) => {
    expect(describeLookup(routes, 'GET', path)).toEqual(expected);
  });

  it.each<[string, string, Outcome]>([
    ['/:a-:b', '/a--', [1, { a: 'a', b: '-' }]],
    ['/:a--:b', '/a---', [1, { a: 'a', b: '-' }]],
    ['/:a--:b', '/a---b', [1, { a: 'a', b: '-b' }]],
    ['/:a~:b', '/a~~', [1, { a: 'a', b: '~' }]],
    ['/:a~:b', '/a~b~', 'none'],
  ])('splits %s at the right separator of %s', (route, path, expected) => {
    expect(describeLookup([['GET', route]], 'GET', path)).toEqual(expected);
  });

  it('keeps "/admin/" for a wildcard registered before its index route', () => {
    // The index route adds "/admin/" to the static map over the wildcard's bare path
    const routes: [string, string][] = [
      ['GET', '/admin/{*path}'],
      ['GET', '/admin'],
    ];

    expect(describeLookup(routes, 'GET', '/admin/')).toEqual([1, {}]);
  });

  it.each<[string, Outcome]>([
    ['/admin/', [1, {}]],
    ['/admin/x', [2, { path: ['x'] }]],
  ])('accepts an index route and then its wildcard on %s', (path, expected) => {
    // Nest registers @Get() before @Get('*') of the same controller
    const routes: [string, string][] = [
      ['GET', '/admin'],
      ['GET', '/admin/{*path}'],
    ];

    expect(describeLookup(routes, 'GET', path)).toEqual(expected);
  });

  it.each<[string, Outcome]>([
    ['/users/1/a/b', [1, { id: '1', path: ['a', 'b'] }]],
    ['/users/1/', [1, { id: '1' }]],
  ])('accepts a wildcard after a parameter on %s', (path, expected) => {
    expect(describeLookup([['GET', '/users/:id/{*path}']], 'GET', path)).toEqual(expected);
  });
});

describe('RouteTable with a wildcard before the end of a path', () => {
  it('gives a path with a final "/" to the route registered first', () => {
    // Given
    const { table } = buildTable([
      ['GET', '/*p/b'],
      ['GET', '/x/b/{*rest}'],
    ]);

    // When
    const match = table.lookup('GET', '/x/b/');

    // Then
    expect(match).toMatchObject({ params: { p: ['x'] } });
  });

  it('is among the routes that next() goes on to', () => {
    // Given
    const { table } = buildTable([
      ['GET', '/:id/edit'],
      ['GET', '/*path/edit'],
    ]);

    const first = table.lookup('GET', '/a/edit');

    if (first === null || typeof first === 'string') throw new TypeError('no route');

    // When
    const rest = [...table.listRest({ method: 'GET' }, '/a/edit', first.entry)];

    // Then
    expect(rest.map(({ params }) => params)).toMatchObject([{ path: ['a'] }]);
  });

  it.each(['/a/EDIT', '/a//edit', '/edit'])('does not take %s for "/*path/edit"', (path) => {
    expect(buildTable([['GET', '/*path/edit']]).table.lookup('GET', path)).toBeNull();
  });
});
