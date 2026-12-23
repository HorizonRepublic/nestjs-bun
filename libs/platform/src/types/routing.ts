import type { BunHttpRequest } from '../adapters/bun-http-request.ts';
import type { BunHttpResponse } from '../adapters/bun-http-response.ts';
import type { RouteHandler } from './route.ts';

/** What the way of a request needs of the adapter. */
export interface RoutingActions {
  readonly answerNotFound: RouteHandler;

  /** Throws for a request the security hook rejects. */
  checkSecurity(request: BunHttpRequest, response: BunHttpResponse): void;

  /** The parsed body; null when there is nothing to wait for. */
  readBody(request: BunHttpRequest): Promise<unknown> | null;

  handleError(error: unknown, request: BunHttpRequest, response: BunHttpResponse): Promise<void>;

  /** For an error that comes after the one that was answered. */
  logError(error: unknown): void;
}
