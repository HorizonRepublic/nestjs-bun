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
