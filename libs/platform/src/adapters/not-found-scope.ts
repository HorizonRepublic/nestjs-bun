import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import { PathMatcher } from '../router/path-matcher.ts';
import { RoutePath } from '../router/route-path.ts';

/**
 * The paths below the global prefix, whose 404 goes through Nest's exception filters.
 *
 * Why: as on Nest's other adapters, any other path is not of the application.
 */
export class NotFoundScope {
  private readonly matchers: readonly PathMatcher[];

  private constructor(
    public readonly prefix: string,
    excludedPaths: readonly string[],
  ) {
    this.matchers = [
      ...NotFoundScope.compile(prefix, true),
      ...excludedPaths.flatMap((path) => NotFoundScope.compile(path, false)),
    ];
  }

  /** Null without a prefix, as every path is of the application then. */
  public static create(
    prefix: string | undefined,
    excludedPaths: readonly string[],
  ): NotFoundScope | null {
    const path = RoutePath.cutFinalSlashes(prefix ?? '');

    return path === '' ? null : new NotFoundScope(path, excludedPaths);
  }

  // Refused for middleware, which would protect nothing; here it only picks the kind of 404
  private static compile(path: string, coversSubPaths: boolean): PathMatcher[] {
    try {
      return [new PathMatcher([NotFoundScope.openPath(path)], coversSubPaths)];
    } catch (error) {
      if (error instanceof UnsupportedFeatureError) return [];

      throw error;
    }
  }

  // Nest gives them without the first "/", unless it is part of a group, as of "{/:lang}/health"
  private static openPath(path: string): string {
    return path.startsWith('/') || path.startsWith('{/') ? path : `/${path}`;
  }

  public covers(path: string): boolean {
    return this.matchers.some((matcher) => matcher.match(path) !== null);
  }
}
