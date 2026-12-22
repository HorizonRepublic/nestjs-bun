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

  // After an error the rest must not run, even when one that waited calls next()
  private isOver = false;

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
    if (this.isOver) return;

    try {
      const index = this.findMatching(start);
      const layer = this.layers[index];

      if (layer === undefined) {
        this.request.mountAt(0);
        this.exits.pass();

        return;
      }

      const result = layer.handler(this.request, this.response, this.createNext(index));

      // Not through next(): a rejection without a reason would let the request pass
      if (result !== undefined) void this.watch(result);
    } catch (error) {
      this.fail(error);
    }
  }

  // The next layer for this path, with its parameters set on the request
  private findMatching(start: number): number {
    for (let index = start; index < this.layers.length; index++) {
      const matcher = this.layers[index]?.matcher ?? null;

      if (matcher === null) {
        this.request.params = {};
        this.request.mountAt(0);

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
    this.exits.fail(error);
  }

  // Exception filters see the whole URL
  private endAtError(): void {
    this.isOver = true;
    this.request.mountAt(0);
  }
}
