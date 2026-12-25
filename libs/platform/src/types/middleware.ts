import type { MiddlewareStack } from '../middleware/middleware-stack.ts';
import type { PathMatcher } from '../router/path-matcher.ts';
import type { ErrorHandler, RouteHandler } from './route.ts';

/** One registered middleware. */
export interface MiddlewareLayer {
  /** Which paths it runs for; null for every path. */
  readonly matcher: PathMatcher | null;
  readonly handler: RouteHandler;
}

/** One registered middleware with four arguments, which takes the errors of others. */
export interface ErrorLayer {
  readonly matcher: PathMatcher | null;
  readonly handler: ErrorHandler;

  /** How many layers were added before it: only their errors reach it. */
  readonly position: number;
}

/** Where the middleware of a request belongs to, and how the request leaves it. */
export interface MiddlewareExits {
  /** Every middleware called next(); the path is the one they left in the URL. */
  pass(path: string): void;

  /** One called next() with an error or with "router". */
  stop(error: unknown): void;

  /** One threw or rejected. */
  fail(error: unknown): void;

  /** Whether a later stage has taken an error over, so that this one has no say any more. */
  hasMovedOn(stack: MiddlewareStack): boolean;

  /** One failed again, whose first error has been dealt with. */
  ignore(error: unknown): void;
}
