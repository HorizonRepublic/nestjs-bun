import { BunHttpRequest } from '../adapters/bun-http-request.ts';
import type { BunHttpResponse } from '../adapters/bun-http-response.ts';
import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import type { PathMatcher } from '../router/path-matcher.ts';
import { RequestTarget } from '../router/request-target.ts';
import type { ErrorLayer, MiddlewareExits, MiddlewareLayer } from '../types/middleware.ts';
import type { NextFunction } from '../types/route.ts';
import type { Route } from '../types/router.ts';
import type { MiddlewareStack } from './middleware-stack.ts';

/**
 * The middleware of one request.
 *
 * Why: next() runs the rest inside its own call, not in a loop after it,
 * so `storage.run(store, next)` of AsyncLocalStorage covers the route too.
 */
export class MiddlewareRun {
  private static readonly skipRoute = 'route';
  private static readonly skipRouter = 'router';

  // After an error the rest must not run, even when one that waited calls next()
  private isOver = false;

  // Grows with each error that error middleware takes, so that what ran before it is known
  private attempt = 0;

  private layers: readonly MiddlewareLayer[];
  private url: string;
  private path: string;

  public constructor(
    private readonly stack: MiddlewareStack,
    route: Route | null,
    private readonly request: BunHttpRequest,
    private readonly response: BunHttpResponse,
    private readonly exits: MiddlewareExits,
  ) {
    request.show();
    this.layers = stack.listFor(route);
    this.url = request.url;
    this.path = RequestTarget.cutQuery(this.url);
  }

  public start(): void {
    this.runFrom(0);
  }

  /** For an error of an earlier stage, which has left its middleware already. */
  public raise(error: unknown): void {
    this.offer(error, this.stack.listErrorLayers(), 'stop');
  }

  private runFrom(start: number): void {
    if (this.isOver) return;

    let layer = this.layers[start - 1];

    try {
      this.request.mountAt(0);

      const index = this.findMatching(
        this.request.url === this.url ? start : this.followUrl(start),
      );

      layer = this.layers[index];

      if (layer === undefined) {
        this.exits.pass(this.path);

        return;
      }

      // Before the call, which may have failed already when it returns
      const { attempt } = this;
      const result = layer.handler(this.request, this.response, this.createNext(index));

      if (result !== undefined) this.follow(result, layer, attempt);
    } catch (error) {
      this.fail(error, layer);
    }
  }

  // Not through next(): a rejection without a reason would let the request pass
  private follow(result: unknown, layer: MiddlewareLayer, attempt: number): void {
    const fail = (error: unknown): void => {
      if (attempt === this.attempt) this.fail(error, layer);
      else this.exits.ignore(error);
    };

    if (result instanceof Promise) result.then(undefined, fail);
    else void MiddlewareRun.watch(result, fail);
  }

  // Another route may need layers the list of the first one leaves out, such as its guard
  private followUrl(start: number): number {
    const last = this.layers[start - 1];

    this.url = this.request.url;
    this.path = RequestTarget.cutQuery(this.url);
    RequestTarget.refuseMalformed(this.url, this.path);
    this.layers = this.stack.listFor(null);

    return last === undefined ? 0 : this.layers.indexOf(last) + 1;
  }

  // The next layer for this path, with its parameters set on the request
  private findMatching(start: number): number {
    for (let index = start; index < this.layers.length; index++) {
      if (this.enter(this.layers[index]?.matcher ?? null)) return index;
    }

    return this.layers.length;
  }

  private enter(matcher: PathMatcher | null): boolean {
    if (matcher === null) {
      this.request.params = {};

      return true;
    }

    const match = matcher.match(this.path);

    if (match === null) return false;

    this.request.params = match.params;
    this.request.mountAt(match.mountEnd);

    return true;
  }

  private createNext(index: number): NextFunction {
    const { attempt } = this;
    let hasPassed = false;

    return (error) => {
      const isError = Boolean(error) && error !== MiddlewareRun.skipRoute;

      // Error middleware has taken over since
      if (attempt !== this.attempt) {
        if (isError) this.exits.ignore(error);

        return;
      }

      if (isError) {
        hasPassed = true;
        this.stop(error, this.layers[index]);

        return;
      }

      // A second next() must not run the route twice, nor go on after an error
      if (hasPassed) return;

      hasPassed = true;
      this.runFrom(index + 1);
    };
  }

  private static async watch(result: unknown, fail: (error: unknown) => void): Promise<void> {
    try {
      await result;
    } catch (error) {
      fail(error);
    }
  }

  private stop(error: unknown, layer: MiddlewareLayer | undefined): void {
    const layers = error === MiddlewareRun.skipRouter ? [] : this.stack.listErrorLayers(layer);

    this.offer(error, layers, 'stop');
  }

  private fail(error: unknown, layer: MiddlewareLayer | undefined): void {
    // Express swaps the prototypes for its own; inside a Nest consumer that shows only here
    if (this.request instanceof BunHttpRequest) {
      this.offer(error, this.stack.listErrorLayers(layer), 'fail');
    } else {
      this.endAtError();
      this.exits.fail(new UnsupportedFeatureError('Express in a middleware'));
    }
  }

  // To the first of the error middleware whose path matches, or out of here
  private offer(error: unknown, layers: readonly ErrorLayer[], exit: 'stop' | 'fail'): void {
    if (this.exits.hasMovedOn(this.stack)) {
      this.exits.ignore(error);

      return;
    }

    this.endAtError();

    const index = layers.findIndex(({ matcher }) => this.enter(matcher));
    const layer = layers[index];

    if (layer === undefined) {
      this.exits[exit](error);

      return;
    }

    this.attempt++;
    this.handle(error, layer, layers.slice(index + 1));
  }

  private handle(error: unknown, layer: ErrorLayer, rest: readonly ErrorLayer[]): void {
    let hasPassed = false;

    const pass = (failure: unknown, exit: 'stop' | 'fail'): void => {
      if (hasPassed) {
        if (failure) this.exits.ignore(failure);

        return;
      }

      hasPassed = true;

      if (exit === 'stop' && (!failure || failure === MiddlewareRun.skipRoute)) {
        this.resume(layer.position);
      } else {
        this.offer(failure, failure === MiddlewareRun.skipRouter ? [] : rest, exit);
      }
    };

    const fail = (failure: unknown): void => {
      pass(failure, 'fail');
    };

    try {
      const result = layer.handler(error, this.request, this.response, (failure) => {
        pass(failure, 'stop');
      });

      if (result !== undefined) void MiddlewareRun.watch(result, fail);
    } catch (failure) {
      fail(failure);
    }
  }

  // The error is dealt with: on with what was added after its middleware
  private resume(position: number): void {
    this.isOver = false;
    this.layers = this.stack.listFor(null);
    this.runFrom(position);
  }

  // Exception filters see the whole URL
  private endAtError(): void {
    this.isOver = true;

    if (this.request instanceof BunHttpRequest) this.request.mountAt(0);
  }
}
