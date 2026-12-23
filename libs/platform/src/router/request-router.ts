import { HttpException, HttpStatus } from '@nestjs/common';

import type { TokenData } from 'path-to-regexp';

import { BunHttpRequest } from '../adapters/bun-http-request.ts';
import type { RequestRoute } from '../types/request.ts';
import type { NextFunction, RouteHandler } from '../types/route.ts';
import type { FirstHandler, LadderRung, RungParams } from '../types/router.ts';
import type { RoutingActions } from '../types/routing.ts';
import type { PathMatcher } from './path-matcher.ts';
import { RequestRun } from './request-run.ts';
import type { RequestTarget } from './request-target.ts';
import { RouteLadder } from './route-ladder.ts';
import { RouteStage } from './route-stage.ts';
import { RouteTable } from './route-table.ts';

/** The middleware and the routes of an application, and which of them a request meets. */
export class RequestRouter {
  // Its target is a host, whatever it looks like; Node closes such a connection
  private static readonly connectMethod = 'CONNECT';
  private static readonly paramTooLongMessage = 'Route parameter too long';

  public readonly firstStage: RouteStage;
  private lastStage: RouteStage;
  private readsBody = false;

  public constructor(
    public readonly actions: RoutingActions,
    maxParamLength: number,
  ) {
    this.firstStage = new RouteStage(
      (request, _response, next) => this.readBody(request, next),
      maxParamLength,
    );

    this.lastStage = this.firstStage;
  }

  public get maxParamLength(): number {
    return this.firstStage.table.maxParamLength;
  }

  /** Adds middleware for the paths of a matcher, or for every path without one. */
  public use(handlers: readonly unknown[], matcher: PathMatcher | null = null): void {
    this.openStage().middleware.add(handlers, matcher);
  }

  /** Bodies are read where the first parser was added: middleware before it sees none. */
  public addBodyReader(): void {
    if (this.readsBody) return;

    this.readsBody = true;
    this.openStage().middleware.addBodyReader();
  }

  public addRoute(
    methods: readonly string[],
    variants: readonly TokenData[],
    handler: RouteHandler,
    description: RequestRoute,
  ): void {
    this.lastStage.table.add(methods, variants, handler, description);
  }

  // The routes that are there already do not wait for what comes now
  private openStage(): RouteStage {
    if (!this.lastStage.table.isEmpty) this.lastStage = this.lastStage.append();

    return this.lastStage;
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

      return this.findRoute(this.firstStage, method, path);
    } catch (error) {
      return {
        handler: () => Promise.reject(error),
        params: {},
        entry: null,
        skipsMiddleware: true,
      };
    }
  }

  public run(first: FirstHandler, request: BunHttpRequest): void {
    new RequestRun(this, first, request).start();
  }

  /** After a hook, which may have changed the URL: the middleware has to be that of the new route. */
  public runChanged(first: FirstHandler, request: BunHttpRequest): void {
    const isSame = request.url === request.target && request.method === request.originalMethod;

    // What Bun normalized stays a 404, whatever its URL is now
    if (isSame || first.skipsMiddleware === true) {
      this.run(first, request);

      return;
    }

    const path = BunHttpRequest.cutQuery(request.url);

    const chosen = this.findRoute(this.firstStage, request.method, path);

    request.params = chosen.params;
    new RequestRun(this, chosen, request, request.url, request.method).start();
  }

  /** What a stage answers a path with; without an entry it has no route for it. */
  public findRoute({ table }: RouteStage, method: string, path: string): FirstHandler {
    const match = table.lookup(method, path);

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
