import type { MatchFunction, TokenData } from 'path-to-regexp';
import { match } from 'path-to-regexp';

import type { RouteParams } from '../types/route.ts';
import { PathDecoder } from './path-decoder.ts';
import { RoutePath } from './route-path.ts';

/**
 * A route path with a wildcard before its end, such as "/*path/edit".
 *
 * Why: the trie cannot tell where such a wildcard ends, so path-to-regexp does, as on NodeAdapter.
 */
export class LoosePattern {
  private readonly matchPath: MatchFunction<RouteParams>;
  private readonly matchDecoded: MatchFunction<RouteParams>;

  private constructor(paths: (string | TokenData)[]) {
    const options = { end: true, sensitive: true };

    this.matchPath = match(paths, { ...options, decode: PathDecoder.decodeEscaped });
    this.matchDecoded = match(paths, { ...options, decode: false });
  }

  /** By the path as registered: which of its groups come first decides the params. */
  public static compileRoute([variant]: readonly TokenData[]): LoosePattern {
    return new LoosePattern([RoutePath.cutFinalSlashes(variant?.originalPath ?? '')]);
  }

  /** By its expanded paths, as each may go on with a wildcard for what is below a mount. */
  public static compileMiddleware(variants: readonly TokenData[]): LoosePattern {
    return new LoosePattern(variants.map((variant) => RoutePath.trimSlash(variant)));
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

  /** The parameters of a request path, or null when it does not match. */
  public match(path: string): RouteParams | null {
    const result = this.matchPath(PathDecoder.decodeKeepingReserved(path));

    return result === false ? null : result.params;
  }

  /** The same for middleware, which runs for every spelling a route may take ("%40" for "@"). */
  public matchAnySpelling(path: string): RouteParams | null {
    const routingPath = PathDecoder.decodeKeepingReserved(path);
    const exact = this.matchPath(routingPath);

    if (exact !== false) return exact.params;

    const decoded = PathDecoder.decodeReserved(routingPath);
    const other = this.matchDecoded(decoded) || this.matchDecoded(decoded.replaceAll('%25', '%'));

    return other === false ? null : other.params;
  }
}
