import { BunHttpRequest } from '../adapters/bun-http-request.ts';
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

  // An error ends routing for good: a next() after it must not reach another route
  private isOver = false;
  private hasFailed = false;

  private stage: RouteStage;
  private rest: Iterator<RouteMatch, void> | null = null;

  // The hook has to see a GET that became a POST, as method-override does
  private checkedMethod: string | null = null;

  // Answers a param that was too long, when no later stage has a route
  private fallback: RouteHandler | null = null;

  public constructor(
    private readonly router: RequestRouter,
    private current: FirstHandler,
    private readonly request: BunHttpRequest,

    // What the current route was looked up with; null for the request as it came
    private url: string | null = null,
    private method: string | null = null,
  ) {
    this.stage = router.firstStage;
  }

  public start(): void {
    try {
      this.checkSecurity();
      this.enterStage();
    } catch (error) {
      this.end(error);
    }
  }

  public pass(path: string): void {
    // One that failed after its next() has already been answered
    if (this.isOver) return;

    const { request } = this;

    this.checkSecurity();

    if (this.isChanged()) this.follow(path);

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
    const { current, request, stage } = this;
    const { middleware } = stage;

    if (!middleware.isEmpty && current.skipsMiddleware !== true) {
      new MiddlewareRun(
        middleware,
        current.entry?.route ?? null,
        request,
        request.res,
        this,
      ).start();

      return;
    }

    const body = middleware.readsBody ? this.router.actions.readBody(request) : null;

    if (body === null) this.callRoute();
    else void this.callWithBody(body);
  }

  private checkSecurity(): void {
    const { request } = this;

    if (request.method === this.checkedMethod) return;

    this.checkedMethod = request.method;
    this.router.actions.checkSecurity(request, request.res);
  }

  private isChanged(): boolean {
    const { method, request, url } = this;

    return (
      request.url !== (url ?? request.target) ||
      request.method !== (method ?? request.originalMethod)
    );
  }

  // The route of the URL and method that middleware left on the request
  private follow(path: string): void {
    const { request } = this;

    this.url = request.url;
    this.method = request.method;
    this.current = this.router.findRoute(this.stage, request.method, path);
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
      this.callHandler(this.fallback ?? this.router.actions.answerNotFound);

      return;
    }

    try {
      const path = BunHttpRequest.cutQuery(this.request.url);

      if (this.isChanged()) RouteTable.assertDecodable(this.request.url, path);

      this.stage = next;
      this.rest = null;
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
      this.checkSecurity();
      this.callNextRoute();
    } catch (failure) {
      this.end(failure);
    }
  }

  private callNextRoute(): void {
    const { current, request, stage } = this;

    if (current.entry !== null) {
      const path = BunHttpRequest.cutQuery(this.url ?? request.target);

      // Handlers of one route all run, whatever the first of them did to the method
      this.rest ??= stage.table.listRest(
        request,
        path,
        current.entry,
        this.method ?? request.originalMethod,
      );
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
      this.fail(error);

      return;
    }

    // The route before may have failed after its next()
    if (!this.isOver) this.callRoute();
  }

  private callHandler(handler: RouteHandler): void {
    try {
      const returned = handler(this.request, this.request.res, this.createNext());

      if (returned instanceof Promise) {
        returned.then(undefined, (error) => {
          this.end(error);
        });
      } else if (returned !== undefined) void this.watch(returned);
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

  // Exception filters answer once; a second failure can only be logged
  private end(error: unknown): void {
    if (this.hasFailed) {
      this.router.actions.logError(error);

      return;
    }

    this.hasFailed = true;
    this.isOver = true;
    void this.router.actions.handleError(error, this.request, this.request.res);
  }
}
