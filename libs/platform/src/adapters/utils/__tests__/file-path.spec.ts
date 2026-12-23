import { resolve, sep } from 'node:path';

import type { SendFileSettings } from '../../../types/send-file.ts';
import { FileOptions } from '../file-options.ts';
import { FilePath } from '../file-path.ts';

const root = '/srv/public';
const names = ['..', '.', '', 'a', 'a.txt', '..\\', '\\..', '...', '%2e%2e', '~', ' ', '..;', '\0'];

// Every path of up to four of the names
const listPaths = (depth: number): string[] =>
  depth === 0
    ? ['']
    : listPaths(depth - 1).flatMap((path) => names.map((name) => `${path}/${name}`));

const resolveOrNull = (path: string, settings: SendFileSettings): string | null => {
  try {
    return FilePath.resolve(path, settings);
  } catch {
    return null;
  }
};

describe('FilePath', () => {
  it('never leads out of the root', () => {
    // Given
    const settings = FileOptions.read({ root, dotfiles: 'allow' });

    const paths = [1, 2, 3, 4]
      .flatMap((depth) => listPaths(depth))
      .flatMap((path) => [path, path.slice(1)]);

    // When
    const found = paths
      .map((path) => resolveOrNull(path, settings))
      .filter((path) => path !== null);

    const outside = found.filter((path) => {
      const real = resolve(path);

      return real !== root && !real.startsWith(`${root}${sep}`);
    });

    // Then
    expect(found.length).toBeGreaterThan(1000);
    expect(outside).toEqual([]);
  });

  it.each([
    ['a/', '/srv/public/a/'],
    ['/a', '/srv/public/a'],
    ['a//b/../c', '/srv/public/a/c'],
  ])('reads "%s" below the root', (path, expected) => {
    expect(FilePath.resolve(path, FileOptions.read({ root }))).toBe(expected);
  });

  it('keeps the slash that asks for an index without a root, too', () => {
    expect(FilePath.resolve('/srv//docs/', FileOptions.read({}))).toBe('/srv/docs/');
  });
});
