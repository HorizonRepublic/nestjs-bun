import type { BunHttpRequest } from '../adapters/bun-http-request.ts';
import { MiddlewareRun } from '../middleware/middleware-run.ts';
import type { MiddlewareStack } from '../middleware/middleware-stack.ts';
import type { MiddlewareExits } from '../types/middleware.ts';
import type { NextFunction, RouteHandler } from '../types/route.ts';
import type { FirstHandler, RouteMatch } from '../types/router.ts';
import type { RequestRouter } from './request-router.ts';
import { RequestTarget } from './request-target.ts';
import type { RouteStage } from './route-stage.ts';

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

  // Whether error middleware of a later stage has got an error of this request
  private isRaised = false;

  private stage: RouteStage;
  private rest: Iterator<RouteMatch, void> | null = null;

  // What the current route was looked up with; null for the request as it came
  private url: string | null = null;
  private method: string | null = null;

  // The hook has to see a GET that became a POST, as method-override does
  private checkedMethod: string | null = null;

  // Answers a param that was too long, when no later stage has a route
  private fallback: RouteHandler | null = null;

  public constructor(
    private readonly router: RequestRouter,
    private current: FirstHandler,
    private readonly request: BunHttpRequest,
  ) {
    this.stage = router.firstStage;
  }

  public start(isHooked: boolean): void {
    try {
      try {
        // What Bun normalized stays a 404, whatever its URL is now
        if (isHooked && this.current.skipsMiddleware !== true && this.isChanged()) this.followUrl();
      } finally {
        // The 400 of a URL that nobody can decode needs its headers too
        this.checkSecurity();
      }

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

  public hasMovedOn(stack: MiddlewareStack): boolean {
    return this.isRaised && stack !== this.stage.middleware;
  }

  public ignore(error: unknown): void {
    this.router.actions.logError(error);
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

      if (this.hasMovedOn(stage.middleware)) {
        if (isFailure) this.ignore(error);

        return;
      }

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

  // Outside the middleware, which checks a new URL itself
  private followUrl(): void {
    const { request } = this;
    const path = RequestTarget.cutQuery(request.url);

    if (this.isChanged()) RequestTarget.refuseMalformed(request.url, path);

    this.follow(path);
    request.params = this.current.params;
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
      this.stage = next;
      this.rest = null;
      this.followUrl();
      this.enterStage();
    } catch (error) {
      this.end(error);
    }
  }

  // What next() does after a route, or after the middleware with an error
  private goOn(error: unknown): void {
    if (this.isOver) return;

    this.request.show();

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
      const path = RequestTarget.cutQuery(this.url ?? request.target);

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
    const { stage } = this;

    const fail = (error: unknown): void => {
      if (this.hasMovedOn(stage.middleware)) this.ignore(error);
      else this.end(error);
    };

    try {
      const returned = handler(this.request, this.request.res, this.createNext());

      if (returned instanceof Promise) returned.then(undefined, fail);
      else if (returned !== undefined) void RequestRun.watch(returned, fail);
    } catch (error) {
      this.end(error);
    }
  }

  // A handler may give a promise of another library
  private static async watch(returned: unknown, fail: (error: unknown) => void): Promise<void> {
    try {
      await returned;
    } catch (error) {
      fail(error);
    }
  }

  // Exception filters answer once; a second failure can only be logged
  private end(error: unknown): void {
    if (this.hasFailed) {
      this.router.actions.logError(error);

      return;
    }

    if (this.raise(error)) return;

    this.hasFailed = true;
    this.isOver = true;
    void this.router.actions.handleError(error, this.request, this.request.res);
  }

  // To the error middleware that was added after the routes of this stage
  private raise(error: unknown): boolean {
    let { next } = this.stage;

    while (next !== null && !next.middleware.handlesErrors) ({ next } = next);

    if (next === null || !RequestTarget.isDecodable(this.request.url)) return false;

    this.isRaised = true;
    this.isOver = false;
    this.stage = next;
    this.rest = null;
    this.follow(RequestTarget.cutQuery(this.request.url));

    new MiddlewareRun(
      next.middleware,
      this.current.entry?.route ?? null,
      this.request,
      this.request.res,
      this,
    ).raise(error);

    return true;
  }
}
