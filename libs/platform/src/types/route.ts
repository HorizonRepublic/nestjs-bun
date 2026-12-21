import type { RequestMethod } from '@nestjs/common';

import type { BunHttpRequest } from '../adapters/bun-http-request.ts';
import type { BunHttpResponse } from '../adapters/bun-http-response.ts';

/** Bun server type used by the adapter. */
export type BunServer = Bun.Server<undefined>;

/** HTTP methods that Bun.serve routes natively. */
export type NativeMethod = Bun.Serve.HTTPMethod;

/** Nest's RequestMethod value for each native method; fails to compile if Nest lacks one. */
export type NativeRequestMethods = {
  readonly [Name in NativeMethod]: (typeof RequestMethod)[Name];
};

/** Route parameters by name; a wildcard gives the segments it took. */
export type RouteParams = Record<string, string | string[]>;

/** Continues with the next handler, or with the error handler when given an error. */
type NextFunction = (error?: unknown) => void;

/** A route or not-found handler that Nest registers. */
export type RouteHandler = (
  request: BunHttpRequest,
  response: BunHttpResponse,
  next: NextFunction,
) => unknown;

/** Nest's global exception layer. */
export type ErrorHandler = (
  error: unknown,
  request: BunHttpRequest,
  response: BunHttpResponse,
  next: NextFunction,
) => unknown;

/** Handlers of one Bun.serve route by method. */
export type NativeMethodHandlers = Partial<
  Record<NativeMethod, Bun.Serve.Handler<Bun.BunRequest, BunServer, Response>>
>;

/** Handlers of one path by method, as the adapter collects them. */
export type RouteMethods = Map<NativeMethod, RouteHandler>;

/** Bun.serve routes. */
export type NativeRoutes = Bun.Serve.Routes<undefined, string>;
