import { match } from 'path-to-regexp';

import { RoutePath } from '../router/route-path.ts';

/** Generated route patterns and request paths for testing route matching against path-to-regexp. */
export abstract class PathCorpus {
  // One piece per Nest 12 path form; "#" becomes a parameter name unique in the pattern
  private static readonly pieces = [
    '/users',
    '/:p#',
    '{/:p#}',
    '/v{1}',
    '{/v}',
    '/:f#{.:e#}',
    '{/*s#}',
    '/*s#',
  ];

  private static readonly segments = ['users', '1', 'v', 'v1', 'a.b', 'x'];
  private static readonly maxPieces = 3;

  /** Every sequence of up to three pieces. */
  public static buildPatterns(): string[] {
    let patterns = [''];
    const all: string[] = [];

    for (let length = 1; length <= PathCorpus.maxPieces; length++) {
      patterns = patterns.flatMap((prefix) =>
        PathCorpus.pieces.map((piece) => prefix + piece.replaceAll('#', String(length))),
      );

      all.push(...patterns);
    }

    return all;
  }

  /** "/" and every path of up to three segments from a small vocabulary. */
  public static buildRequestPaths(): string[] {
    let paths = [''];
    const all = ['/'];

    for (let length = 1; length <= PathCorpus.maxPieces; length++) {
      paths = paths.flatMap((prefix) =>
        PathCorpus.segments.map((segment) => `${prefix}/${segment}`),
      );

      all.push(...paths);
    }

    return all;
  }

  /** Request paths where the expanded variants of a pattern match differently from the pattern itself. */
  public static findExpansionMismatches(pattern: string, paths: string[]): string[] {
    const original = match(pattern, { decode: false });
    const variants = RoutePath.expand(pattern).map((variant) => match(variant, { decode: false }));

    return paths.filter((path) => {
      const expected = original(path);
      const matches = variants.map((variant) => variant(path)).filter((result) => result !== false);

      if (expected === false) return matches.length > 0;

      return !matches.some((result) => Bun.deepEquals(result.params, expected.params));
    });
  }
}
