import { stringify } from 'path-to-regexp';

import { RoutePath } from '../route-path.ts';

const expandToStrings = (path: string): string[] =>
  RoutePath.expand(path).map((variant) => stringify(variant));

describe('RoutePath.expand', () => {
  it.each([
    ['/users', ['/users']],
    ['/users/:id/posts/:postId', ['/users/:id/posts/:postId']],
    ['/users{/:id}', ['/users/:id', '/users']],
    ['/a{/:b{/:c}}', ['/a/:b/:c', '/a/:b', '/a']],
    ['/files/{*path}', ['/files/*path', '/files/']],
    ['{*any}', ['/*any', '/']],
    ['users', ['/users']],
  ])('expands %s', (path, expected) => {
    expect(expandToStrings(path)).toEqual(expected);
  });

  it('keeps one copy of paths that two groups produce alike', () => {
    expect(expandToStrings('/a{/b}{/b}')).toEqual(['/a/b/b', '/a/b', '/a']);
  });

  it('keeps the first of two variants that differ only in parameter names, as platform-node does', () => {
    expect(expandToStrings('/a{/:x}{/:y}')).toEqual(['/a/:x/:y', '/a/:x', '/a']);
  });

  it('expands up to six groups, as platform-node does', () => {
    expect(RoutePath.canExpand('/a{/b}{/c}{/d}{/e}{/f}{/g}')).toBe(true);
    expect(RoutePath.canExpand('/a{/b}{/c}{/d}{/e}{/f}{/g}{/h}')).toBe(false);
  });
});

describe('RoutePath.isNative', () => {
  it.each(['/', '/users', '/users/:id/posts/:postId', '/v1.2/users', '/a/:b_c'])(
    'routes %s natively',
    (path) => {
      expect(RoutePath.expand(path).every((variant) => RoutePath.isNative(variant))).toBe(true);
    },
  );

  it.each([
    '/files/*path',
    '/:file{.:ext}',
    '/report.:lang',
    '/users/',
    '/caf%C3%A9',
    '/:"quoted name"',
    '/a//b',
  ])('leaves %s to the JavaScript router', (path) => {
    expect(RoutePath.expand(path).some((variant) => !RoutePath.isNative(variant))).toBe(true);
  });

  it('gives Bun.serve the pattern of a native path', () => {
    const [variant] = RoutePath.expand('/users/:id');

    expect(variant === undefined ? undefined : RoutePath.toNative(variant)).toBe('/users/:id');
  });
});
