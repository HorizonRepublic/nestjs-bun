import type { PathMatcher } from '../router/path-matcher.ts';
import type { RouteHandler } from './route.ts';

/** One registered middleware. */
export interface MiddlewareLayer {
  /** Which paths it runs for; null for every path. */
  readonly matcher: PathMatcher | null;
  readonly handler: RouteHandler;
}

/** How a request leaves the middleware. */
export interface MiddlewareExits {
  /** Every middleware called next(); the path is the one they left in the URL. */
  pass(path: string): void;

  /** One called next() with an error or with "router". */
  stop(error: unknown): void;

  /** One threw or rejected. */
  fail(error: unknown): void;
}
