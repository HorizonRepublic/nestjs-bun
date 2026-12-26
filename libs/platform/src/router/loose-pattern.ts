import type { MatchFunction, MatchResult, TokenData } from 'path-to-regexp';
import { match } from 'path-to-regexp';

import type { RouteParams } from '../types/route.ts';
import type { PathMatch, PathWay } from '../types/router.ts';
import { PathDecoder } from './path-decoder.ts';
import { RoutePath } from './route-path.ts';

/**
 * A path with a wildcard before its end, such as "/*path/edit".
 *
 * Why: the trie cannot tell where such a wildcard ends, so path-to-regexp does, as on NodeAdapter.
 */
export class LoosePattern implements PathWay {
  // Text a request may also send escaped, which a routing path then keeps so
  private static readonly escapable = /[#$%&+,:;=?@]/;

  // Each route and middleware asks for the same one, which a client can make long
  private static lastPath = '';
  private static lastRoutingPath = '';

  private readonly matchPath: MatchFunction<RouteParams>;

  // For middleware alone: other forms of a path that a route may match too
  private readonly matchDecoded: MatchFunction<RouteParams> | null;

  /** Takes the path as registered, as which of its groups come first decides the params. */
  public constructor(
    variant: TokenData,
    private readonly isMount: boolean,
  ) {
    const path = RoutePath.cutFinalSlashes(variant.originalPath ?? '');

    // Not a wildcard of our own for what is below: after another one it takes a single segment
    const options = { end: !isMount, sensitive: true };

    this.matchPath = match(path, { ...options, decode: PathDecoder.decodeEscaped });

    this.matchDecoded = LoosePattern.escapable.test(path)
      ? match(path, { ...options, decode: false })
      : null;
  }

  /** Whether the trie cannot hold a path: a wildcard is not its whole last segment. */
  public static isNeeded(variant: TokenData): boolean {
    const segments = RoutePath.toSegments(variant);

    return segments.some(
      (segment, index) =>
        segment.some(({ type }) => type === 'wildcard') &&
        (segment.length > 1 || index < segments.length - 1),
    );
  }

  /** Whether NodeAdapter ranks it among the trie's routes: "/v-*rest" goes before "/:id". */
  public static isRanked(variant: TokenData): boolean {
    const segments = RoutePath.toSegments(variant);
    const [first, second, ...others] = segments.at(-1) ?? [];
    const isTextFirst = first?.type === 'text' && second?.type === 'wildcard';

    return (
      isTextFirst &&
      others.length === 0 &&
      segments.slice(0, -1).every((segment) => segment.every(({ type }) => type !== 'wildcard'))
    );
  }

  /** The parameters of a request that a route takes, or null. */
  public matchRoute(path: string): RouteParams | null {
    const result = this.matchPath(LoosePattern.decode(path));

    return result === false ? null : result.params;
  }

  /** For middleware, which runs for every spelling a route may take ("%40" for "@"). */
  public match(path: string): PathMatch | null {
    const routingPath = LoosePattern.decode(path);
    const result = this.matchPath(routingPath) || this.matchOtherForms(routingPath);

    if (result === false) return null;

    return {
      params: result.params,
      mountEnd: this.isMount ? LoosePattern.findEnd(path, result.path) : 0,
    };
  }

  private static decode(path: string): string {
    if (path !== LoosePattern.lastPath) {
      LoosePattern.lastRoutingPath = PathDecoder.decodeKeepingReserved(path);
      LoosePattern.lastPath = path;
    }

    return LoosePattern.lastRoutingPath;
  }

  private matchOtherForms(routingPath: string): MatchResult<RouteParams> | false {
    // Without an escape they are the path that has just been compared
    if (this.matchDecoded === null || !routingPath.includes('%')) return false;

    const decoded = PathDecoder.decodeReserved(routingPath);

    return (
      this.matchDecoded(decoded) ||
      this.matchDecoded(decoded.replaceAll(PathDecoder.encodedPercent, '%'))
    );
  }

  // Counted in segments, as the matched text is decoded and the request path is not
  private static findEnd(path: string, matched: string): number {
    let end = 0;

    for (let left = RoutePath.cutFinalSlashes(matched).split('/').length - 1; left > 0; left--) {
      const next = path.indexOf('/', end + 1);

      if (next === -1) return path.length;

      end = next;
    }

    return end;
  }
}
