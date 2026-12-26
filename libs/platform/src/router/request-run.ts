import { BunHttpRequest } from '../adapters/bun-http-request.ts';
import { BodyReader } from '../body-parser/body-reader.ts';
import { FailedCallbackError } from '../errors/failed-callback.error.ts';
import { MiddlewareRun } from '../middleware/middleware-run.ts';
import type { MiddlewareStack } from '../middleware/middleware-stack.ts';
import type { MiddlewareExits } from '../types/middleware.ts';
import type { NextFunction, RouteHandler } from '../types/route.ts';
import type { FirstHandler, RouteMatch } from '../types/router.ts';
import { NextSignal } from './next-signal.ts';
import type { RequestRouter } from './request-router.ts';
import { RequestTarget } from './request-target.ts';
import type { RouteStage } from './route-stage.ts';

/**
 * One request on its way through the stages: their middleware, then their routes.
 *
 * Why no async methods: every request would pay for one more promise.
 */
export class RequestRun implements MiddlewareExits {
  /** Grows with every error: a plain next() from before it must not reach another route. */
  public turn = 0;

  // Whether nothing of the application may run any more but the filters
  private isDone = false;
  private hasFailed = false;

  private stage: RouteStage;
  private middlewareRun: MiddlewareRun | null = null;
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

  public start(): void {
    try {
      // First, as the 400 of a URL that nobody can decode needs its headers too
      this.checkSecurity();

      // By a hook or a listener of the server. What Bun normalized stays a 404, whatever its URL is
      if (this.current.skipsMiddleware !== true && this.isChanged()) this.followUrl();

      this.enterStage();
    } catch (error) {
      this.refuse(error);
    }
  }

  /** For a request that a hook has refused: error middleware may still answer it, as on Node. */
  public startFailed(error: unknown): void {
    const { current, request, stage } = this;

    // First as always: middleware behind the one that takes the error may answer by itself
    // But not for a hook that has answered: nothing is left to protect, and its error would be lost
    try {
      if (!request.res.headersSent) this.checkSecurity();
    } catch (refusal) {
      // Without error middleware nobody can let the request in, so the hook has the say
      this.refuse(this.hasErrorMiddleware() ? refusal : error);

      return;
    }

    // raise() goes on from here, or it would look behind the first stage only
    if (
      stage.middleware.handlesErrors &&
      current.skipsMiddleware !== true &&
      RequestTarget.isReadable(request.url)
    ) {
      this.jumpTo(stage);
    }

    this.raise(error);
  }

  private hasErrorMiddleware(): boolean {
    let stage: RouteStage | null = this.stage;

    while (stage !== null) {
      if (stage.middleware.handlesErrors) return true;

      stage = stage.next;
    }

    return false;
  }

  public pass(path: string): void {
    const { request } = this;

    try {
      this.checkSecurity();

      if (this.isChanged()) this.follow(path);
    } catch (error) {
      this.refuse(error);

      return;
    }

    // Middleware saw the parameters of its own path
    request.params = this.current.params;
    this.callRoute();
  }

  public leave(): void {
    this.turn++;
    this.request.show();
    this.isDone = true;
    this.callHandler(this.router.actions.answerNotFound);
  }

  public raise(error: unknown): void {
    // It has been answered for, as one failure often brings others
    if (this.isDone) return;

    this.turn++;

    // One without a reason must not pass for none
    const reason = RequestRun.explain(error);

    if (!this.offerSafely(reason)) this.end(reason);
  }

  public refuse(error: unknown): void {
    this.turn++;
    this.end(RequestRun.explain(error));
  }

  private static explain(error: unknown): unknown {
    if (error) return error;

    return new FailedCallbackError();
  }

  // Called from promises and timers, where nobody would catch what it throws
  private offerSafely(error: unknown): boolean {
    try {
      return this.offer(error);
    } catch {
      return false;
    }
  }

  // To error middleware behind the point the request has got to, here or in a later stage
  private offer(error: unknown): boolean {
    // Express swaps the prototype for its own when it is called inside middleware
    if (!(this.request instanceof BunHttpRequest)) return false;

    // Such a request has seen no middleware, so none may bring it on
    if (this.current.skipsMiddleware === true) return false;
    if (this.middlewareRun?.take(error) === true) return true;

    // Nobody can tell which guard would have been in charge of it
    if (!RequestTarget.isReadable(this.request.url)) return false;

    let { next } = this.stage;

    while (next !== null) {
      if (next.middleware.handlesErrors && this.jumpTo(next).take(error)) return true;

      ({ next } = next);
    }

    return false;
  }

  private jumpTo(stage: RouteStage): MiddlewareRun {
    this.stage = stage;
    this.rest = null;
    this.follow(RequestTarget.cutQuery(this.request.url));

    return this.openMiddleware();
  }

  private openMiddleware(): MiddlewareRun {
    const { current, request, stage } = this;
    const route = current.entry?.route ?? null;

    this.middlewareRun = new MiddlewareRun(stage.middleware, route, request, request.res, this);

    return this.middlewareRun;
  }

  // Handlers get it without its object. A second call must not pass the middleware of the next stage
  private createNext(): NextFunction {
    const { stage, turn } = this;

    return (error) => {
      const isPlain = NextSignal.isPlain(error);

      if (!isPlain && error !== NextSignal.router) {
        this.raise(error);
      } else if (stage === this.stage && turn === this.turn) {
        if (isPlain) this.goOn();
        else this.leave();
      }
    };
  }

  private enterStage(): void {
    const { request, stage } = this;
    const { middleware } = stage;

    this.middlewareRun = null;

    if (this.meetsMiddleware()) {
      this.openMiddleware().start();

      return;
    }

    const body =
      this.current.skipsMiddleware === true
        ? RequestRun.dropBody(request)
        : RequestRun.readBody(middleware, request);

    if (body === null) this.callRoute();
    else void this.callWithBody(body);
  }

  private meetsMiddleware(): boolean {
    const { entry, skipsMiddleware } = this.current;
    const { middleware } = this.stage;

    if (middleware.isEmpty || skipsMiddleware === true) return false;

    return entry === null || !middleware.isBeside(entry.route);
  }

  // The client has to hear what is wrong with its URL, not with its body
  private static dropBody({ webRequest, res }: BunHttpRequest): Promise<unknown> | null {
    const mayMissAnswer =
      BodyReader.isExpected(webRequest) && BodyReader.losesEarlyAnswer(webRequest);

    return mayMissAnswer ? BodyReader.drop(webRequest, res.partListener) : null;
  }

  // One that is refused at once fails like one that is refused later
  private static readBody(
    middleware: MiddlewareStack,
    request: BunHttpRequest,
  ): Promise<unknown> | null {
    try {
      return middleware.readBody(request);
    } catch (error) {
      return Promise.reject(error);
    }
  }

  private checkSecurity(): void {
    const { request } = this;

    if (request.method === this.checkedMethod) return;

    // The hook of Nest sets its headers each time, over those of middleware. A refusal keeps its own
    const restoreHeaders = this.checkedMethod === null ? null : request.res.saveHeaders();

    this.checkedMethod = request.method;

    this.router.actions.checkSecurity(request, request.res);
    restoreHeaders?.();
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

    // Kept for the 404 of a route that has passed the request on, as on Node
    if (entry !== null) this.request.route = entry.route.description;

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
      this.refuse(error);
    }
  }

  // What a plain next() does after a route
  private goOn(): void {
    this.request.show();

    try {
      this.checkSecurity();
      this.callNextRoute();
    } catch (error) {
      this.refuse(error);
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

    if (match.keepsParams !== true) request.params = match.params;

    request.route = match.entry.route.description;
    this.callHandler(match.handler);
  }

  private async callWithBody(body: Promise<unknown>): Promise<void> {
    const { turn } = this;

    try {
      const value = await body;

      // Else it was only dropped, and a server in front may have set one
      if (this.current.skipsMiddleware !== true) this.request.body = value;
    } catch (error) {
      this.raise(error);

      return;
    }

    // The route before may have failed after its next()
    if (turn === this.turn) this.callRoute();
  }

  private callHandler(handler: RouteHandler): void {
    try {
      const returned = handler(this.request, this.request.res, this.createNext());

      if (returned instanceof Promise) {
        returned.then(undefined, (error) => {
          this.failRoute(error);
        });
      } else if (returned !== undefined) void this.watch(returned);
    } catch (error) {
      this.failRoute(error);
    }
  }

  // Of the last handler, the one for unknown paths, too
  private failRoute(error: unknown): void {
    if (this.isDone) this.end(RequestRun.explain(error));
    else this.raise(error);
  }

  // A handler may give a promise of another library
  private async watch(returned: unknown): Promise<void> {
    try {
      await returned;
    } catch (error) {
      this.failRoute(error);
    }
  }

  // Exception filters answer once; a second failure can only be logged
  private end(error: unknown): void {
    if (this.hasFailed) {
      this.router.actions.logError(error);

      return;
    }

    this.hasFailed = true;
    this.isDone = true;
    void this.router.actions.handleError(error, this.request, this.request.res);
  }
}
