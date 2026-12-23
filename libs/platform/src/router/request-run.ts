import { BunHttpRequest } from '../adapters/bun-http-request.ts';
import type { BunHttpResponse } from '../adapters/bun-http-response.ts';
import { MiddlewareRun } from '../middleware/middleware-run.ts';
import type { MiddlewareExits } from '../types/middleware.ts';
import type { NextFunction, RouteHandler } from '../types/route.ts';
import type { FirstHandler, RouteMatch } from '../types/router.ts';
import type { RequestRouter } from './request-router.ts';
import type { RouteStage } from './route-stage.ts';
import { RouteTable } from './route-table.ts';

/**
 * One request on its way through the stages: their middleware, then their routes.
 *
 * Why no async methods: every request would pay for one more promise.
 */
export class RequestRun implements MiddlewareExits {
  // next('router') skips the other routes, as in Express; next('route') is a plain next()
  private static readonly skipRouter = 'router';
  private static readonly skipRoute = 'route';

  private readonly response: BunHttpResponse;

  // An error ends routing for good: a next() after it must not reach another route
  private isOver = false;

  private stage: RouteStage;
  private rest: Iterator<RouteMatch, void> | null = null;
  private next: NextFunction;

  // What the current route was looked up with
  private url: string;
  private method: string;

  // What answers when no stage has a route: a 404, or a 414 of one that had a param too long
  private fallback: RouteHandler;

  private readonly onRejected = (error: unknown): void => {
    this.end(error);
  };

  public constructor(
    private readonly router: RequestRouter,
    private current: FirstHandler,
    private readonly request: BunHttpRequest,
  ) {
    this.response = request.res;
    this.stage = router.firstStage;
    this.url = request.url;
    this.method = request.method;
    this.fallback = router.actions.answerNotFound;
    this.next = this.createNext();
  }

  public start(): void {
    try {
      this.router.actions.checkSecurity(this.request, this.response);
      this.enterStage();
    } catch (error) {
      this.end(error);
    }
  }

  public pass(path: string): void {
    // One that failed after its next() has already been answered
    if (this.isOver) return;

    const { router, request } = this;

    // As method-override does: a GET that became a POST has not been checked as one
    if (request.method !== request.originalMethod) {
      router.actions.checkSecurity(request, this.response);
    }

    if (request.url !== this.url || request.method !== this.method) this.follow(path);

    // Middleware saw the parameters of its own path
    request.params = this.current.params;
    this.callRoute();
  }

  public stop(error: unknown): void {
    this.goOn(error);
  }

  public fail(error: unknown): void {
    if (!this.isOver) this.end(error);
  }

  // As in Express, a falsy value is no error: callbacks pass on their null
  private static endsRouting(error: unknown): boolean {
    return Boolean(error) && error !== RequestRun.skipRoute;
  }

  // Handlers get it without its object. A second call must not pass the middleware of the next stage
  private createNext(): NextFunction {
    const { stage } = this;

    return (error) => {
      const isFailure = RequestRun.endsRouting(error) && error !== RequestRun.skipRouter;

      if (stage === this.stage || isFailure) this.goOn(error);
    };
  }

  private enterStage(): void {
    const { current, request, response, stage } = this;
    const { middleware } = stage;

    if (!middleware.isEmpty && current.skipsMiddleware !== true) {
      new MiddlewareRun(middleware, current.entry?.route ?? null, request, response, this).start();

      return;
    }

    const body = middleware.readsBody ? this.router.actions.readBody(request) : null;

    if (body === null) this.callRoute();
    else void this.callWithBody(body);
  }

  // The route of the URL and method that middleware left on the request
  private follow(path: string): void {
    const { request } = this;

    this.url = request.url;
    this.method = request.method;
    this.current = this.router.findRoute(this.stage, this.method, path);
  }

  private callRoute(): void {
    const { entry, handler, skipsMiddleware } = this.current;

    this.request.route = entry?.route.description;

    if (entry !== null || skipsMiddleware === true) {
      this.callHandler(handler);

      return;
    }

    if (handler !== this.router.actions.answerNotFound) this.fallback = handler;

    this.leaveStage();
  }

  private leaveStage(): void {
    const { next } = this.stage;

    if (next === null) {
      this.callHandler(this.fallback);

      return;
    }

    try {
      const path = BunHttpRequest.cutQuery(this.request.url);

      if (this.request.url !== this.url) RouteTable.assertDecodable(this.request.url, path);

      this.stage = next;
      this.rest = null;
      this.next = this.createNext();
      this.follow(path);
      this.request.params = this.current.params;
      this.enterStage();
    } catch (error) {
      this.end(error);
    }
  }

  // What next() does after a route, or after the middleware with an error
  private goOn(error: unknown): void {
    if (this.isOver) return;

    this.isOver = RequestRun.endsRouting(error);

    if (this.isOver) {
      if (error === RequestRun.skipRouter) this.callHandler(this.router.actions.answerNotFound);
      else this.end(error);

      return;
    }

    try {
      this.callNextRoute();
    } catch (failure) {
      this.router.actions.failRequest(failure, this.response);
    }
  }

  private callNextRoute(): void {
    const { current, request, stage } = this;

    if (current.entry !== null) {
      const path = BunHttpRequest.cutQuery(this.url);

      this.rest ??= stage.table.listRest(this.method, path, current.entry);
    }

    const match = this.rest?.next().value;

    if (match === undefined) {
      this.leaveStage();

      return;
    }

    request.params = match.params;
    request.route = match.entry.route.description;
    this.callHandler(match.handler);
  }

  private async callWithBody(body: Promise<unknown>): Promise<void> {
    try {
      this.request.body = await body;
    } catch (error) {
      this.end(error);

      return;
    }

    this.callRoute();
  }

  private callHandler(handler: RouteHandler): void {
    try {
      const returned = handler(this.request, this.response, this.next);

      if (returned instanceof Promise) returned.then(undefined, this.onRejected);
      else if (returned !== undefined) void this.watch(returned);
    } catch (error) {
      this.end(error);
    }
  }

  // A handler may give a promise of another library
  private async watch(returned: unknown): Promise<void> {
    try {
      await returned;
    } catch (error) {
      this.end(error);
    }
  }

  private end(error: unknown): void {
    this.isOver = true;
    void this.router.actions.handleError(error, this.request, this.response);
  }
}
