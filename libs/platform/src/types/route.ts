import type { BunHttpRequest } from '../adapters/bun-http-request.ts';
import type { BunHttpResponse } from '../adapters/bun-http-response.ts';

/** Bun server type used by the adapter. */
export type BunServer = Bun.Server<undefined>;

/** HTTP methods that Bun.serve routes natively. */
export type NativeMethod = Bun.Serve.HTTPMethod;

/** Route parameters by name, as Bun.serve passes them. */
export type RouteParams = Bun.BunRequest['params'];

/** Continues with the next handler, or with the error handler when given an error. */
export type NextFunction = (error?: unknown) => void;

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

/** Bun.serve routes. */
export type NativeRoutes = Bun.Serve.Routes<undefined, string>;
