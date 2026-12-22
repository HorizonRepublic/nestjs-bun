import type { TokenData } from 'path-to-regexp';
import { noop } from 'rxjs';

import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import type { RouteParams } from '../types/route.ts';
import type { Route } from '../types/router.ts';
import { EmptyParams } from '../types/router.ts';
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

  // No route parameter can have this name, as it holds a "/"
  private static readonly subPathName = '/';

  private static readonly finalSlashes = /\/+$/;

  // No limit: a long parameter must not switch a middleware off
  private readonly table = new RouteTable(Infinity, EmptyParams.Refuse);
  private readonly patterns: readonly RoutePattern[];

  public constructor(givenPath: string, coversSubPaths: boolean) {
    // The route of "/admin/" also answers "/admin", so its middleware must run there
    const path = givenPath.replace(PathMatcher.finalSlashes, '');

    if (!RoutePath.canExpand(path)) {
      throw new UnsupportedFeatureError(`Middleware path "${path}"`);
    }

    const exact = RoutePath.expand(path);

    const variants = coversSubPaths
      ? [...exact, ...RoutePath.appendWildcard(exact, PathMatcher.subPathName)]
      : exact;

    this.table.add([PathMatcher.method], variants, noop);
    this.patterns = PathMatcher.compile(variants);
  }

  /** The parameters of a request path, or null when it does not match. */
  public match(path: string): RouteParams | null {
    const match = this.table.lookup(PathMatcher.method, path);

    if (match === null || match === RouteTable.paramTooLong) return null;

    delete match.params[PathMatcher.subPathName];

    return match.params;
  }

  /** False only when no request path can match both; any doubt gives true. */
  public mayMeet(route: Route): boolean {
    const patterns = PathMatcher.compile(route.variants);

    return this.patterns.some((own) => patterns.some((other) => own.mayOverlap(other)));
  }

  // Without the final "/", which a request may add or leave out
  private static compile(variants: readonly TokenData[]): RoutePattern[] {
    return variants.map((variant) => RoutePattern.compile(RoutePath.trimSlash(variant)));
  }
}
