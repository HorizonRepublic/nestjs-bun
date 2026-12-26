import type { BunHttpRequest } from '../adapters/bun-http-request.ts';
import type { PathMatcher } from '../router/path-matcher.ts';
import type { ErrorHandler, RouteHandler } from './route.ts';

/** Gives the parsed body; null when there is nothing to wait for. */
export type ReadBody = (request: BunHttpRequest) => Promise<unknown> | null;

/** One registered middleware, or a step that parses bodies. */
export interface MiddlewareLayer {
  /** Which paths it runs for; null for every path. */
  readonly matcher: PathMatcher | null;
  readonly handler: RouteHandler;
  readonly isBodyReader: boolean;
}

/** One registered middleware with four arguments, which takes the errors of others. */
export interface ErrorLayer {
  readonly matcher: PathMatcher | null;
  readonly handler: ErrorHandler;

  /** How many layers were added before it: only their errors reach it. */
  readonly position: number;
}

/** What the middleware of a request tells the request. */
export interface MiddlewareExits {
  /** Grows with every error: a plain next() from before it must not bring the request on. */
  readonly turn: number;

  /** Every middleware called next(); the path is the one they left in the URL. */
  pass(path: string): void;

  /** One called next() with "router": nothing else of the application runs. */
  leave(): void;

  /** One failed, now or after its next(): on to error middleware, or to the filters. */
  raise(error: unknown): void;

  /** Nobody but the filters may deal with it, such as a URL no middleware could judge. */
  refuse(error: unknown): void;
}
