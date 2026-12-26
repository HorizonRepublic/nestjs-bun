import { BunHttpRequest } from '../adapters/bun-http-request.ts';
import type { BunHttpResponse } from '../adapters/bun-http-response.ts';
import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import { NextSignal } from '../router/next-signal.ts';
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
  private layers: readonly MiddlewareLayer[];
  private url: string;
  private path: string;

  // How far the request has got, and never back: errors only go to what comes after it
  private current: MiddlewareLayer | null = null;
  private passedLayers = 0;
  private passedErrorLayers = 0;
  private hasLeft = false;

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

  /** Hands an error to the next error middleware for the path; false when there is none left. */
  public take(error: unknown): boolean {
    const { errorLayers } = this.stack;

    // Express swaps the prototypes for its own; inside a Nest consumer that shows only here
    if (!(this.request instanceof BunHttpRequest)) return false;

    this.request.mountAt(0);

    if (this.passedErrorLayers >= errorLayers.length) return false;

    if (!RequestTarget.isReadable(this.request.url)) return false;

    const path = RequestTarget.cutQuery(this.request.url);
    const position = this.measureProgress();

    while (this.passedErrorLayers < errorLayers.length) {
      const layer = errorLayers[this.passedErrorLayers++];

      if (layer !== undefined && layer.position >= position && this.enter(layer.matcher, path)) {
        this.current = null;
        this.passedLayers = layer.position;
        this.hasLeft = false;

        this.handle(error, layer);

        return true;
      }
    }

    return false;
  }

  private handle(error: unknown, { handler, position }: ErrorLayer): void {
    // Positions count every layer, not those of one route
    this.layers = this.stack.listFor(null);

    try {
      this.follow(handler(error, this.request, this.response, this.createNext(position)));
    } catch (failure) {
      this.exits.raise(this.explain(failure));
    }
  }

  private measureProgress(): number {
    if (this.hasLeft) return Infinity;

    return this.current === null ? this.passedLayers : this.stack.countUpTo(this.current);
  }

  private runFrom(start: number): void {
    const index = this.findNext(start);

    if (index === null) return;

    const layer = this.layers[index];

    if (layer === undefined) {
      this.hasLeft = true;
      this.exits.pass(this.path);

      return;
    }

    this.current = layer;

    try {
      this.follow(layer.handler(this.request, this.response, this.createNext(index + 1)));
    } catch (error) {
      this.exits.raise(this.explain(error));
    }
  }

  // Null for a request that nobody can bring on
  private findNext(start: number): number | null {
    try {
      this.request.mountAt(0);

      return this.findMatching(this.request.url === this.url ? start : this.followUrl(start));
    } catch (error) {
      this.exits.refuse(this.explain(error));

      return null;
    }
  }

  // Not through next(): a rejection without a reason would let the request pass
  private follow(result: unknown): void {
    if (result instanceof Promise) {
      result.then(undefined, (error) => {
        this.exits.raise(this.explain(error));
      });
    } else if (result !== undefined) void this.watch(result);
  }

  private createNext(start: number): NextFunction {
    const { turn } = this.exits;
    let hasPassed = false;

    return (error) => {
      const isPlain = NextSignal.isPlain(error);

      if (!isPlain && error !== NextSignal.router) {
        hasPassed = true;
        this.exits.raise(error);

        return;
      }

      // A second next() must not run the route twice, nor one from before an error
      if (hasPassed || turn !== this.exits.turn) return;

      hasPassed = true;

      if (isPlain) {
        this.runFrom(start);
      } else {
        // Or the prefix of the application would be looked for in what is left of the URL
        this.request.mountAt(0);
        this.exits.leave();
      }
    };
  }

  private async watch(result: unknown): Promise<void> {
    try {
      await result;
    } catch (error) {
      this.exits.raise(this.explain(error));
    }
  }

  private explain(error: unknown): unknown {
    return this.request instanceof BunHttpRequest
      ? error
      : new UnsupportedFeatureError('Express in a middleware');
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
      if (this.enter(this.layers[index]?.matcher ?? null, this.path)) return index;
    }

    return this.layers.length;
  }

  private enter(matcher: PathMatcher | null, path: string): boolean {
    if (matcher === null) {
      this.request.params = {};

      return true;
    }

    const match = matcher.match(path);

    if (match === null) return false;

    this.request.params = match.params;
    this.request.mountAt(match.mountEnd);

    return true;
  }
}
