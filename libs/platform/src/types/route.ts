import type { AbstractHttpAdapter } from '@nestjs/core';

import type { BunHttpRequest } from '../adapters/bun-http-request.ts';
import type { BunHttpResponse } from '../adapters/bun-http-response.ts';
import type { Callback } from './callback.ts';

/** Bun server type used by the adapter. */
export type BunServer = Bun.Server<unknown> & {
  /** What the socket is bound to, a path for a Unix one; Bun has it, its types do not. */
  readonly address?: Bun.SocketAddress | string | null;
};

/**
 * Route parameters by name; a wildcard gives the segments it took.
 *
 * @publicApi
 */
export type RouteParams = Record<string, string | string[]>;

/**
 * Continues with the next handler, or with the error handler when given an error.
 *
 * @publicApi
 */
export type NextFunction = (error?: unknown) => void;

/** A route or not-found handler that Nest registers. */
export type RouteHandler = (
  request: BunHttpRequest,
  response: BunHttpResponse,
  next: NextFunction,
) => unknown;

/** The handlers of one route, also in lists as Express takes them. */
export type RouteHandlers = readonly (RouteHandler | readonly RouteHandler[])[];

/** Nest's global exception layer. */
export type ErrorHandler = (
  error: unknown,
  request: BunHttpRequest,
  response: BunHttpResponse,
  next: NextFunction,
) => unknown;

/** Bun.serve routes. */
export type NativeRoutes = Bun.Serve.RoutesWithUpgrade<unknown, string>;

/** What `setOnRequestHook()` takes; the request goes on once it calls `done`. */
export type RequestHook = (
  request: BunHttpRequest,
  response: BunHttpResponse,
  done: Callback,
) => unknown;

/** What `setOnResponseHook()` takes. */
export type ResponseHook = (request: BunHttpRequest, response: BunHttpResponse) => unknown;

/** What Nest expects of `applyVersionFilter()`; it only passes on what the handler returns. */
export type VersionedHandler = ReturnType<AbstractHttpAdapter['applyVersionFilter']>;
