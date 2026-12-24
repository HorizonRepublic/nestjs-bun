import { HttpStatus } from '@nestjs/common';

import { Loopback } from '../../testing/loopback.ts';
import { RawHttp } from '../../testing/raw-http.ts';
import type { NativeRoutes } from '../../types/route.ts';
import type { LadderRung, RungParams } from '../../types/router.ts';
import { RequestTarget } from '../request-target.ts';
import { RouteLadder } from '../route-ladder.ts';

const findRung = (depth: number, endsWithSlash = false, gap: number | null = null): LadderRung => {
  const rung = RouteLadder.listRungs(depth).find(
    (candidate) =>
      candidate.names.length === depth &&
      candidate.endsWithSlash === endsWithSlash &&
      candidate.gap === gap,
  );

  if (rung === undefined) throw new RangeError(`No rung of depth ${depth}`);

  return rung;
};

describe('RouteLadder.listRungs', () => {
  it('lists the root, and per depth a rung with its "/" twin, also around an empty segment', () => {
    // When
    const paths = RouteLadder.listRungs(2).map((rung) => rung.path);

    // Then
    expect(paths).toEqual([
      '/',
      '/:p1',
      '/:p1/',
      '/:p1//',
      '/:p1/:p2',
      '/:p1/:p2/',
      '/:p1//:p2',
      '/:p1//:p2/',
      '/:p1/:p2//',
    ]);
  });
});

describe('RouteLadder.wasNormalized', () => {
  it.each<[path: string, depth: number, endsWithSlash: boolean, params: RungParams]>([
    ['/', 0, true, {}],
    ['/a', 1, false, { p1: 'a' }],
    ['/a/b/', 2, true, { p1: 'a', p2: 'b' }],
    ['/a%5Cb', 1, false, { p1: 'a\\b' }],
    ['/a%2F..%2Fb', 1, false, { p1: 'a/../b' }],
    ['/%7B', 1, false, { p1: '{' }],
    ['/caf%C3%A9', 1, false, { p1: 'caf\u00e9' }],
    ['/..a/b.', 2, false, { p1: '..a', p2: 'b.' }],
  ])('keeps %s, whose URL holds the raw segments', (path, depth, endsWithSlash, params) => {
    // Given
    const rung = findRung(depth, endsWithSlash);

    // When
    const wasNormalized = RouteLadder.wasNormalized(path, rung, params);

    // Then
    expect(wasNormalized).toBe(false);
  });

  it.each<[path: string, depth: number, endsWithSlash: boolean, params: RungParams]>([
    ['/b', 3, false, { p1: 'a', p2: '..', p3: 'b' }],
    ['/a/b', 3, false, { p1: 'a', p2: '.', p3: 'b' }],
    ['/', 1, false, { p1: '..' }],
    ['/', 2, false, { p1: 'a', p2: '..' }],
    ['/a/b', 1, false, { p1: 'a\\b' }],
    ['/b', 1, false, { p1: 'a\\..\\b' }],
    ['/', 1, false, { p1: 'a\\..' }],
    ['/caf%C3%A9', 1, false, { p1: 'x\\..\\caf\u00e9' }],
    ['/a/b/', 1, true, { p1: 'a\\b' }],
    ['/a/b', 2, true, { p1: 'a', p2: 'b' }],
    ['/a/b/', 2, false, { p1: 'a', p2: 'b' }],
  ])('tells that %s was normalized from the raw segments', (path, depth, endsWithSlash, params) => {
    // Given
    const rung = findRung(depth, endsWithSlash);

    // When
    const wasNormalized = RouteLadder.wasNormalized(path, rung, params);

    // Then
    expect(wasNormalized).toBe(true);
  });
});

describe('RouteLadder with an empty segment', () => {
  it.each<[path: string, gap: number, endsWithSlash: boolean, params: RungParams, was: boolean]>([
    ['/a//b', 1, false, { p1: 'a', p2: 'b' }, false],
    ['/a//b/', 1, true, { p1: 'a', p2: 'b' }, false],
    ['/a/b//', 2, true, { p1: 'a', p2: 'b' }, false],
    ['/a/b', 1, false, { p1: 'a', p2: 'b' }, true],
    ['/a/b/', 2, true, { p1: 'a', p2: 'b' }, true],
    ['/a//b', 1, false, { p1: 'a', p2: '..' }, true],
    ['/a/', 1, false, { p1: 'a', p2: '..' }, true],
    ['//b', 1, false, { p1: '..', p2: 'b' }, true],
  ])('tells for %s whether it was normalized', (path, gap, endsWithSlash, params, was) => {
    expect(RouteLadder.wasNormalized(path, findRung(2, endsWithSlash, gap), params)).toBe(was);
  });

  it.each<[path: string, gap: number | null | undefined]>([
    ['/a/b', null],
    ['/a//b', 1],
    ['/a/b//', 2],
    ['/a//', 1],
    ['//a', undefined],
    ['//', undefined],
    ['/a///b', undefined],
    ['/a//b//c', undefined],
    [`/a/${'/b'.repeat(15)}`, 1],
    [`/a/${'/b'.repeat(16)}`, undefined],
  ])('picks for %s the rung Bun.serve would', (path, gap) => {
    expect(RouteLadder.matchPath(path, 32).rung?.gap).toBe(gap);
  });
});

// What a Bun.serve route saw, sent back as JSON
const describeRequest = (rungPath: string, request: Request, params: RungParams): Response =>
  Response.json({
    rung: rungPath,
    method: request.method,
    params,
    path: RequestTarget.parse(request.url).text,
  });

// Bun behaviour the ladder relies on, pinned on a socket
describe('RouteLadder on Bun.serve', () => {
  let server: Bun.Server<unknown>;

  beforeAll(() => {
    const routes: NativeRoutes = {};

    for (const { path } of RouteLadder.listRungs(3)) {
      routes[path] = (request): Response => describeRequest(path, request, request.params);
    }

    server = Bun.serve<unknown>({
      hostname: Loopback.host,
      port: 0,
      development: false,
      routes,
      fetch: (request): Response => describeRequest('fetch', request, {}),
    });
  });

  afterAll(async () => {
    await server.stop(true);
  });

  const send = async (line: string): Promise<unknown> => {
    const response = await RawHttp.send(server.port ?? 0, `${line}\r\nHost: h.test`);

    return JSON.parse(RawHttp.readBody(response));
  };

  it.each<[target: string, rung: string, params: RungParams, path: string]>([
    ['/a/../b', '/:p1/:p2/:p3', { p1: 'a', p2: '..', p3: 'b' }, '/b'],
    ['/a/%2e%2E/b', '/:p1/:p2/:p3', { p1: 'a', p2: '..', p3: 'b' }, '/b'],
    ['/a/./b', '/:p1/:p2/:p3', { p1: 'a', p2: '.', p3: 'b' }, '/a/b'],
    ['/a\\..\\b', '/:p1', { p1: 'a\\..\\b' }, '/b'],
    ['/a\\b', '/:p1', { p1: 'a\\b' }, '/a/b'],
    ['/a%5Cb', '/:p1', { p1: 'a\\b' }, '/a%5Cb'],
    ['/a%2F..%2Fb', '/:p1', { p1: 'a/../b' }, '/a%2F..%2Fb'],
    ['/{', '/:p1', { p1: '{' }, '/%7B'],
    ['/a/', '/:p1/', { p1: 'a' }, '/a/'],
    ['/', '/', {}, '/'],
    ['/a//b', '/:p1//:p2', { p1: 'a', p2: 'b' }, '/a//b'],
    ['/a//b/', '/:p1//:p2/', { p1: 'a', p2: 'b' }, '/a//b/'],
    ['/a/b//', '/:p1/:p2//', { p1: 'a', p2: 'b' }, '/a/b//'],
    ['/a//..', '/:p1//:p2', { p1: 'a', p2: '..' }, '/a/'],
    ['/a/../..//b', 'fetch', {}, '//b'],
    ['//b', 'fetch', {}, '//b'],
    ['/a///b', 'fetch', {}, '/a///b'],
    ['/a/b/c/d', 'fetch', {}, '/a/b/c/d'],
    ['/a/b/../../../c', 'fetch', {}, '/c'],
  ])(
    'matches %s on the raw target and hands over a normalized URL',
    async (target, rung, params, path) => {
      // When
      const seen = await send(`GET ${target} HTTP/1.1`);

      // Then
      expect(seen).toEqual({ rung, method: 'GET', params, path });
    },
  );

  it.each(['QUERY', 'PROPFIND', 'TRACE', 'OPTIONS'])(
    'hands a %s request to the rung',
    async (method) => {
      // When
      const seen = await send(`${method} /a HTTP/1.1`);

      // Then
      expect(seen).toEqual({ rung: '/:p1', method, params: { p1: 'a' }, path: '/a' });
    },
  );

  it('answers 501 itself to a method it does not know', async () => {
    // When
    const response = await RawHttp.send(server.port ?? 0, 'FOO /a HTTP/1.1\r\nHost: h.test');

    // Then
    expect(RawHttp.readStatus(response)).toBe(HttpStatus.NOT_IMPLEMENTED);
  });

  it('drops the body of a rung response to HEAD', async () => {
    // When
    const response = await RawHttp.send(server.port ?? 0, 'HEAD /a HTTP/1.1\r\nHost: h.test');

    // Then
    expect([RawHttp.readStatus(response), RawHttp.readBody(response)]).toEqual([HttpStatus.OK, '']);
  });

  it('matches the highest maxPathSegments, and no deeper rung', async () => {
    // Given: one rung more shows where Bun.serve stops telling them apart
    const highest = RouteLadder.highestMaxPathSegments;
    const routes: NativeRoutes = {};

    for (const { path, names } of RouteLadder.listRungs(highest + 1)) {
      routes[path] = (): Response => new Response(String(names.length));
    }

    const deep = Bun.serve<unknown>({
      hostname: Loopback.host,
      port: 0,
      development: false,
      routes,
      websocket: {},
    });

    try {
      // When
      const depths = await Promise.all(
        [highest, highest + 1].map(async (depth) => {
          const response = await RawHttp.send(
            deep.port ?? 0,
            `GET ${'/a'.repeat(depth)}/ HTTP/1.1\r\nHost: h.test`,
          );

          return Number(RawHttp.readBody(response));
        }),
      );

      const last = await RawHttp.send(
        deep.port ?? 0,
        `GET ${'/a'.repeat(highest)} HTTP/1.1\r\nHost: h.test`,
      );

      // Then
      expect(Number(RawHttp.readBody(last))).toBe(highest);
      expect(depths).toEqual([highest, highest + 1]);
    } finally {
      await deep.stop(true);
    }
  });
});
