import { HttpException, HttpStatus } from '@nestjs/common';

import { BunHttpRequest } from '../adapters/bun-http-request.ts';
import type { BunHttpResponse } from '../adapters/bun-http-response.ts';
import { MiddlewareStack } from '../middleware/middleware-stack.ts';
import type { NextFunction } from '../types/route.ts';
import type {
  FirstHandler,
  LadderRung,
  RouteEntry,
  RouteMatch,
  RungParams,
} from '../types/router.ts';
import type { RoutingActions } from '../types/routing.ts';
import { RequestRun } from './request-run.ts';
import type { RequestTarget } from './request-target.ts';
import { RouteLadder } from './route-ladder.ts';
import { RouteTable } from './route-table.ts';

/** The middleware and the routes of an application, and which of them a request meets. */
export class RequestRouter {
  // Its target is a host, whatever it looks like; Node closes such a connection
  private static readonly connectMethod = 'CONNECT';
  private static readonly paramTooLongMessage = 'Route parameter too long';

  public readonly middleware: MiddlewareStack;
  public readonly table: RouteTable;

  public constructor(
    public readonly actions: RoutingActions,
    maxParamLength: number,
  ) {
    this.table = new RouteTable(maxParamLength);

    this.middleware = new MiddlewareStack((request, _response, next) =>
      this.readBody(request, next),
    );
  }

  /** The first handler; a path that cannot be decoded or routed still reaches the filters. */
  public lookUp(
    { method }: Request,
    target: RequestTarget,
    rung: LadderRung | null,
    params: RungParams,
  ): FirstHandler {
    try {
      const { path } = target;

      // NodeAdapter answers 400 before it looks for a route
      target.assertDecodable();

      // NodeAdapter routes the raw target, which a normalized URL may no longer be
      const isPath = method !== RequestRouter.connectMethod;

      if (!isPath || rung === null || RouteLadder.wasNormalized(path, rung, params)) {
        return { ...this.buildNotFound(), skipsMiddleware: true };
      }

      return this.findRoute(method, path);
    } catch (error) {
      return {
        handler: () => Promise.reject(error),
        params: {},
        entry: null,
        skipsMiddleware: true,
      };
    }
  }

  public run(
    first: FirstHandler,
    request: BunHttpRequest,
    response: BunHttpResponse,
    changedPath: string | null = null,
  ): void {
    new RequestRun(this, first, request, response, changedPath).start();
  }

  /** After a hook, which may have changed the URL: the middleware has to be that of the new route. */
  public runChanged(first: FirstHandler, request: BunHttpRequest): void {
    const path = BunHttpRequest.cutQuery(request.url);

    // What Bun normalized stays a 404, whatever its URL is now
    const chosen =
      first.skipsMiddleware === true ? first : this.followRequest(first, request, path);

    request.params = chosen.params;
    this.run(chosen, request, request.res, path);
  }

  /** The route of the URL and method that middleware left on the request. */
  public followRequest(first: FirstHandler, request: BunHttpRequest, path: string): FirstHandler {
    const isSame = request.url === request.target && request.method === request.originalMethod;

    return isSame ? first : this.findRoute(request.method, path);
  }

  /** The other routes of a path, which next() goes on to. */
  public listRest(
    entry: RouteEntry | null,
    request: BunHttpRequest,
    path: string | null,
  ): Iterator<RouteMatch, void> {
    if (entry === null) return [].values();

    return this.table.listRest(
      request.method,
      path ?? BunHttpRequest.cutQuery(request.target),
      entry,
    );
  }

  private findRoute(method: string, path: string): FirstHandler {
    const match = this.table.lookup(method, path);

    if (match === RouteTable.paramTooLong) {
      return { handler: RequestRouter.answerParamTooLong, params: {}, entry: null };
    }

    return match ?? this.buildNotFound();
  }

  private static answerParamTooLong(this: void): never {
    throw new HttpException(RequestRouter.paramTooLongMessage, HttpStatus.URI_TOO_LONG);
  }

  // A new one each time: middleware may write to the params
  private buildNotFound(): FirstHandler {
    return { handler: this.actions.answerNotFound, params: {}, entry: null };
  }

  // The body as a step of the middleware; no promise for a request without one
  private readBody(request: BunHttpRequest, next: NextFunction): Promise<void> | undefined {
    const body = this.actions.readBody(request);

    if (body !== null) return RequestRouter.passBody(body, request, next);

    next();

    return undefined;
  }

  private static async passBody(
    body: Promise<unknown>,
    request: BunHttpRequest,
    next: NextFunction,
  ): Promise<void> {
    request.body = await body;
    next();
  }
}
