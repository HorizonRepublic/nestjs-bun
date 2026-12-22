import type { BunHttpRequest } from '../adapters/bun-http-request.ts';
import type { BunHttpResponse } from '../adapters/bun-http-response.ts';
import type { MiddlewareExits, MiddlewareLayer } from '../types/middleware.ts';

/**
 * The middleware of one request.
 *
 * Why: next() runs the rest inside its own call, not in a loop after it,
 * so `storage.run(store, next)` of AsyncLocalStorage covers the route too.
 */
export class MiddlewareRun {
  private static readonly skipRoute = 'route';

  public constructor(
    private readonly layers: readonly MiddlewareLayer[],
    private readonly path: string,
    private readonly request: BunHttpRequest,
    private readonly response: BunHttpResponse,
    private readonly exits: MiddlewareExits,
  ) {}

  public start(): void {
    this.runFrom(0);
  }

  private runFrom(start: number): void {
    try {
      const index = this.findMatching(start);
      const layer = this.layers[index];

      if (layer === undefined) {
        this.exits.pass();

        return;
      }

      const result = layer.handler(this.request, this.response, this.createNext(index));

      // Not through next(): a rejection without a reason would let the request pass
      if (result !== undefined) void this.watch(result);
    } catch (error) {
      this.exits.fail(error);
    }
  }

  // The next layer for this path, with its parameters set on the request
  private findMatching(start: number): number {
    for (let index = start; index < this.layers.length; index++) {
      const matcher = this.layers[index]?.matcher ?? null;
      const params = matcher === null ? {} : matcher.match(this.path);

      if (params !== null) {
        this.request.params = params;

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
      this.exits.fail(error);
    }
  }
}
