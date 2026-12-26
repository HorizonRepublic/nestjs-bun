import type { TokenData } from 'path-to-regexp';

import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import type { PathMatch, PathWay, Route } from '../types/router.ts';
import { LoosePattern } from './loose-pattern.ts';
import { RoutePath } from './route-path.ts';
import { RoutePattern } from './route-pattern.ts';
import { SlashedWay } from './slashed-way.ts';
import { TrieWay } from './trie-way.ts';

/**
 * Tells whether a request path belongs to a middleware.
 *
 * Why: it matches with the table the routes use, so no spelling of a path,
 * such as "/%61dmin" or "/admin/", reaches a route past its middleware.
 */
export class PathMatcher {
  // Requests are compared decoded, so such a path would silently protect nothing
  private static readonly escape = /%[\da-f]{2}/i;

  // Names what is below a mount, where only the shape of a path counts
  private static readonly belowName = 'below';

  // One per way to read a path, fullest first: the first that matches is the mount path
  private readonly ways: readonly PathWay[];

  // Null where a wildcard before the end may take anything
  private readonly patterns: readonly RoutePattern[] | null;

  public constructor(paths: readonly string[], coversSubPaths: boolean) {
    const full = paths.map((path) => PathMatcher.openWildcard(path));

    this.ways = full.flatMap((path) => PathMatcher.buildWays(path, coversSubPaths));
    this.patterns = PathMatcher.compile(full, coversSubPaths);
  }

  // Without a slash before it a wildcard takes the first one too, so "*path" is also "/"
  private static openWildcard(path: string): string {
    const own = RoutePath.cutFinalSlashes(path);

    if (RoutePath.findBareWildcard(own) === null) {
      return RoutePath.leavesWildcard(own) ? `{${own}}` : path;
    }

    return own.startsWith('*') ? `{${own}}` : own;
  }

  /** What the first matching path took of a request path, or null when none matches. */
  public match(path: string): PathMatch | null {
    for (const way of this.ways) {
      const match = way.match(path);

      if (match !== null) return match;
    }

    return null;
  }

  private static buildWays(path: string, coversSubPaths: boolean): PathWay[] {
    const variants = PathMatcher.expand(path);
    const loose = variants.find((variant) => LoosePattern.isNeeded(variant));

    // The whole path at once: the groups of such a path are left to path-to-regexp too
    if (loose !== undefined) return [new LoosePattern(loose, coversSubPaths)];

    const ways = variants.map(
      (variant) => new TrieWay(variant, coversSubPaths && !PathMatcher.isRoot(variant, path)),
    );

    const wildcard = RoutePath.findBareWildcard(path);

    return wildcard === null ? ways : ways.map((way) => new SlashedWay(way, wildcard));
  }

  // Then it is only itself, as on NodeAdapter: "/" in a list, and what "/{index.html}" leaves
  // without its group. "{/:lang}" leaves nothing, which covers every path
  private static isRoot({ tokens }: TokenData, path: string): boolean {
    const [token, ...others] = tokens;

    const isAlone =
      path === '/' ||
      path.startsWith('/{') ||
      RoutePath.cutGroups(RoutePath.cutFinalSlashes(path)) === '/';

    return isAlone && others.length === 0 && token?.type === 'text' && token.value === '/';
  }

  private static expand(givenPath: string): TokenData[] {
    // The route of "/admin/" also answers "/admin", so its middleware must run there
    const path = RoutePath.cutFinalSlashes(givenPath);
    const variants = PathMatcher.expandEnds(path, givenPath !== path && path !== '');

    if (variants.length === 0 || variants.some((variant) => PathMatcher.hasEscape(variant))) {
      throw new UnsupportedFeatureError(`Middleware path "${path}"`);
    }

    return variants;
  }

  // With a "/" of its own at the end, a request may add one more
  private static expandEnds(path: string, hasSlash: boolean): TokenData[] {
    if (!RoutePath.canExpand(path)) return [];

    const variants = RoutePath.expand(path);

    if (!hasSlash) return variants;

    // A wildcard at the end takes that "/" itself; with one after it, it would no longer be at the end
    const slashed = RoutePath.expand(`${path}/`).filter(
      (variant) => !LoosePattern.isNeeded(variant),
    );

    return [...variants, ...slashed];
  }

  private static hasEscape({ tokens }: TokenData): boolean {
    return tokens.some((token) => token.type === 'text' && PathMatcher.escape.test(token.value));
  }

  /** False only when no request path can match both; any doubt gives true. */
  public mayMeet(route: Route): boolean {
    const own = this.patterns;
    const theirs = PathMatcher.compileVariants(route.variants);

    if (own === null || theirs === null) return true;

    // The table leaves it to path-to-regexp, which reads escapes in its text in another way
    if (RoutePath.endsWithSlashedGroup(route.variants)) return true;

    return own.some((pattern) => theirs.some((other) => pattern.mayOverlap(other)));
  }

  private static compile(paths: readonly string[], coversSubPaths: boolean): RoutePattern[] | null {
    const variants = paths.flatMap((path) => {
      const own = PathMatcher.expand(path);

      if (!coversSubPaths) return own;

      const mounts = own.filter((variant) => !PathMatcher.isRoot(variant, path));

      return [...own, ...RoutePath.appendWildcard(mounts, PathMatcher.belowName)];
    });

    return PathMatcher.compileVariants(variants);
  }

  // Several, where a group between two is left out: "/admin//" of "/admin/{:page}/" serves "/admin/"
  private static listTrimmed(variant: TokenData): TokenData[] {
    const shorter = RoutePath.trimSlash(variant);

    return RoutePath.endsWithSlash(variant)
      ? [...PathMatcher.listTrimmed(shorter), variant]
      : [shorter];
  }

  // Without the final "/", which a request may add or leave out; one that has it may get a second
  private static compileVariants(variants: readonly TokenData[]): RoutePattern[] | null {
    if (variants.some((variant) => LoosePattern.isNeeded(variant))) return null;

    return variants
      .flatMap((variant) => PathMatcher.listTrimmed(variant))
      .map((variant) => RoutePattern.compile(variant));
  }
}
