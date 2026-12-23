import type { BunHttpRequest } from '../adapters/bun-http-request.ts';
import type { BunHttpResponse } from '../adapters/bun-http-response.ts';
import { MiddlewareRun } from '../middleware/middleware-run.ts';
import type { MiddlewareExits } from '../types/middleware.ts';
import type { NextFunction, RouteHandler } from '../types/route.ts';
import type { FirstHandler, RouteMatch } from '../types/router.ts';
import type { RequestRouter } from './request-router.ts';

/**
 * One request on its way through the middleware and the routes.
 *
 * Why no async methods: every request would pay for one more promise.
 */
export class RequestRun implements MiddlewareExits {
  // next('router') skips the other routes, as in Express; next('route') is a plain next()
  private static readonly skipRouter = 'router';
  private static readonly skipRoute = 'route';

  // An error ends routing for good: a next() after it must not reach another route
  private isOver = false;

  private rest: Iterator<RouteMatch, void> | null = null;
  private current: FirstHandler;

  // Handlers get them without their object
  private readonly next: NextFunction = (error) => {
    this.goOn(error);
  };

  private readonly onRejected = (error: unknown): void => {
    this.end(error);
  };

  public constructor(
    private readonly router: RequestRouter,
    private readonly first: FirstHandler,
    private readonly request: BunHttpRequest,
    private readonly response: BunHttpResponse,
    private path: string | null,
  ) {
    this.current = first;
  }

  public start(): void {
    const { router, first, request, response } = this;

    try {
      router.actions.checkSecurity(request, response);

      if (!router.middleware.isEmpty && first.skipsMiddleware !== true) {
        const route = first.entry?.route ?? null;

        new MiddlewareRun(router.middleware, route, request, response, this).start();

        return;
      }

      request.route = first.entry?.route.description;

      const body = router.actions.readBody(request);

      if (body === null) this.callHandler(first.handler);
      else void this.callWithBody(body, first.handler);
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

    // Middleware saw the parameters of its own path
    this.current = router.followRequest(this.first, request, path);
    this.path = path;
    request.params = this.current.params;
    request.route = this.current.entry?.route.description;
    this.callHandler(this.current.handler);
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

  // What next() does after a route, or after the middleware with an error
  private goOn(error: unknown): void {
    if (this.isOver) return;

    this.isOver = RequestRun.endsRouting(error);

    if (this.isOver && error !== RequestRun.skipRouter) {
      this.end(error);

      return;
    }

    try {
      this.callNextRoute();
    } catch (failure) {
      this.router.actions.failRequest(failure, this.response);
    }
  }

  private callNextRoute(): void {
    const { router, request } = this;

    this.rest ??= router.listRest(this.current.entry, request, this.path);

    const match = this.isOver ? undefined : this.rest.next().value;

    if (match !== undefined) {
      request.params = match.params;
      request.route = match.entry.route.description;
    }

    this.callHandler(match?.handler ?? router.actions.answerNotFound);
  }

  private async callWithBody(body: Promise<unknown>, handler: RouteHandler): Promise<void> {
    try {
      this.request.body = await body;
    } catch (error) {
      this.end(error);

      return;
    }

    this.callHandler(handler);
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
