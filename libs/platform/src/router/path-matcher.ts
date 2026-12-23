import type { TokenData } from 'path-to-regexp';
import { noop } from 'rxjs';

import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import type { PathMatch, PathWay, Route } from '../types/router.ts';
import { TableUse } from '../types/router.ts';
import { LoosePattern } from './loose-pattern.ts';
import { RoutePath } from './route-path.ts';
import { RoutePattern } from './route-pattern.ts';
import { RouteTable } from './route-table.ts';

/**
 * Tells whether a request path belongs to a middleware.
 *
 * Why: it matches with the table the routes use, so no spelling of a path,
 * such as "/%61dmin" or "/admin/", reaches a route past its middleware.
 */
export class PathMatcher {
  // Nest checks the method itself, so the table needs only one
  private static readonly method = 'ANY';

  // Requests are compared decoded, so such a path would silently protect nothing
  private static readonly escape = /%[\da-f]{2}/i;

  // No limit: a long parameter must not switch a middleware off
  private static readonly maxParamLength = Infinity;

  // One per way to read a path, fullest first: the first that matches is the mount path
  private readonly ways: readonly PathWay[];

  // Null where a wildcard before the end may take anything
  private readonly patterns: readonly RoutePattern[] | null;

  public constructor(
    paths: readonly string[],
    private readonly coversSubPaths: boolean,
  ) {
    const ways = paths.flatMap((path) => PathMatcher.expand(path, coversSubPaths));

    this.ways = ways.map((variants) => PathMatcher.buildWay(variants));
    this.patterns = PathMatcher.compile(ways.flat());
  }

  /** What the first matching path took of a request path, or null when none matches. */
  public match(path: string): PathMatch | null {
    for (const { table, needsSlash, subPathName } of this.ways) {
      const match = table.lookup(PathMatcher.method, path);

      if (match === null || match === RouteTable.paramTooLong) continue;

      const { params } = match;
      const subPath = params[subPathName];

      if (needsSlash && subPath === undefined && !path.endsWith('/')) continue;

      delete params[subPathName];

      return { params, mountEnd: this.coversSubPaths ? PathMatcher.findEnd(path, subPath) : 0 };
    }

    return null;
  }

  // Counted in segments, as the parameters are decoded and the request path is not
  private static findEnd(path: string, subPath: string | string[] | undefined): number {
    let end = path.length;

    for (let left = subPath?.length ?? 0; left > 0; left--) end = path.lastIndexOf('/', end - 1);

    return path.endsWith('/', end) ? end - 1 : end;
  }

  private static expand(givenPath: string, coversSubPaths: boolean): TokenData[][] {
    // The route of "/admin/" also answers "/admin", so its middleware must run there
    const path = RoutePath.cutFinalSlashes(givenPath);

    const variants = RoutePath.canExpand(path) ? RoutePath.expand(path) : [];

    if (variants.length === 0 || variants.some((variant) => PathMatcher.hasEscape(variant))) {
      throw new UnsupportedFeatureError(`Middleware path "${path}"`);
    }

    // In a list "/" is only itself, as on NodeAdapter
    const isMount = coversSubPaths && givenPath !== '/';

    return variants.map((variant) =>
      isMount
        ? [variant].concat(RoutePath.appendWildcard([variant], PathMatcher.nameSubPath(variant)))
        : [variant],
    );
  }

  private static hasEscape({ tokens }: TokenData): boolean {
    return tokens.some((token) => token.type === 'text' && PathMatcher.escape.test(token.value));
  }

  // Longer than the whole path, so none of its parameters has this name
  private static nameSubPath({ originalPath = '' }: TokenData): string {
    return '/'.repeat(originalPath.length + 1);
  }

  private static buildWay(variants: readonly TokenData[]): PathWay {
    const table = new RouteTable(PathMatcher.maxParamLength, TableUse.Middleware);

    table.add([PathMatcher.method], variants, noop);

    return {
      table,

      // "/files/" of "/files/{*path}" is not "/files"
      needsSlash: variants.some((variant) => RoutePath.endsWithSlash(variant)),
      subPathName: variants[0] === undefined ? '' : PathMatcher.nameSubPath(variants[0]),
    };
  }

  /** False only when no request path can match both; any doubt gives true. */
  public mayMeet(route: Route): boolean {
    const own = this.patterns;
    const theirs = PathMatcher.compile(route.variants);

    if (own === null || theirs === null) return true;

    return own.some((pattern) => theirs.some((other) => pattern.mayOverlap(other)));
  }

  // Without the final "/", which a request may add or leave out
  private static compile(variants: readonly TokenData[]): RoutePattern[] | null {
    if (variants.some((variant) => LoosePattern.isNeeded(variant))) return null;

    return variants.map((variant) => RoutePattern.compile(RoutePath.trimSlash(variant)));
  }
}
