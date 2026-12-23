import { PathMatcher } from '../path-matcher.ts';

describe('LoosePattern as the path of a middleware', () => {
  it.each([
    ['/*org/:team-admin', '/acme/dev-admin/members/list', '/acme/dev-admin'],
    ['/*org/:file.json', '/a/b/x.json/meta/raw', '/a/b/x.json'],
    ['/*path/edit', '/a%2Fb/%65dit/', '/a%2Fb/%65dit'],
    ['/v-*rest', '/v-1/a/b', '/v-1/a/b'],
    ['/*path/a@b', '/x/a%40b/c', '/x/a%40b'],
    ['/*path/50%', '/x/50%25/c', '/x/50%25'],
  ])('mounts %s on %s up to %s', (pattern, path, mount) => {
    // Given
    const sut = new PathMatcher([pattern], true);

    // When
    const match = sut.match(path);

    // Then
    expect(path.slice(0, match?.mountEnd)).toBe(mount);
  });

  it('takes nothing below its path when it is exact', () => {
    // Given
    const sut = new PathMatcher(['/*path/edit'], false);

    // When / Then
    expect(sut.match('/a/edit')).toMatchObject({ mountEnd: 0, params: { path: ['a'] } });
    expect(sut.match('/a/edit/b')).toBeNull();
    expect(sut.match('/edit')).toBeNull();
  });
});
