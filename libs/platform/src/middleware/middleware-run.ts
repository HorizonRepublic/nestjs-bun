import { BunHttpRequest } from '../adapters/bun-http-request.ts';
import type { BunHttpResponse } from '../adapters/bun-http-response.ts';
import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import { RequestTarget } from '../router/request-target.ts';
import type { MiddlewareExits, MiddlewareLayer } from '../types/middleware.ts';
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

  // After an error the rest must not run, even when one that waited calls next()
  private isOver = false;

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

  private runFrom(start: number): void {
    if (this.isOver) return;

    try {
      this.request.mountAt(0);

      const index = this.findMatching(
        this.request.url === this.url ? start : this.followUrl(start),
      );

      const layer = this.layers[index];

      if (layer === undefined) {
        this.exits.pass(this.path);

        return;
      }

      const result = layer.handler(this.request, this.response, this.createNext(index));

      // Not through next(): a rejection without a reason would let the request pass
      if (result instanceof Promise) {
        result.then(undefined, (error) => {
          this.fail(error);
        });
      } else if (result !== undefined) void this.watch(result);
    } catch (error) {
      this.fail(error);
    }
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
      const matcher = this.layers[index]?.matcher ?? null;

      if (matcher === null) {
        this.request.params = {};

        return index;
      }

      const match = matcher.match(this.path);

      if (match !== null) {
        this.request.params = match.params;
        this.request.mountAt(match.mountEnd);

        return index;
      }
    }

    return this.layers.length;
  }

  private createNext(index: number): (error?: unknown) => void {
    let hasPassed = false;

    return (error) => {
      if (Boolean(error) && error !== MiddlewareRun.skipRoute) {
        hasPassed = true;
        this.endAtError();
        this.exits.stop(error);

        return;
      }

      // A second next() must not run the route twice, nor go on after an error
      if (hasPassed) return;

      hasPassed = true;
      this.runFrom(index + 1);
    };
  }

  private async watch(result: unknown): Promise<void> {
    try {
      await result;
    } catch (error) {
      this.fail(error);
    }
  }

  private fail(error: unknown): void {
    this.endAtError();

    // Express swaps the prototypes for its own; inside a Nest consumer that shows only here
    const isOurs = this.request instanceof BunHttpRequest;

    this.exits.fail(isOurs ? error : new UnsupportedFeatureError('Express in a middleware'));
  }

  // Exception filters see the whole URL
  private endAtError(): void {
    this.isOver = true;

    if (this.request instanceof BunHttpRequest) this.request.mountAt(0);
  }
}
