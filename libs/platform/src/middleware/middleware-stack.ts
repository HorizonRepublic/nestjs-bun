import type { BunHttpRequest } from '../adapters/bun-http-request.ts';
import type { BunHttpResponse } from '../adapters/bun-http-response.ts';
import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import type { MiddlewareExits } from '../types/middleware.ts';
import type { RouteHandler } from '../types/route.ts';

/**
 * The middleware of `app.use()`, run in the order it was added.
 *
 * Why: next() runs the rest inside its own call, not in a loop after it,
 * so `storage.run(store, next)` of AsyncLocalStorage covers the route too.
 */
export class MiddlewareStack {
  // (error, request, response, next), as Express tells error middleware apart
  private static readonly errorMiddlewareLength = 4;

  private static readonly skipRoute = 'route';

  private readonly layers: RouteHandler[] = [];
  private hasMiddleware = false;

  public constructor(private readonly readBody: RouteHandler) {}

  /** Then the adapter reads the body and calls the route itself, which is faster. */
  public get isEmpty(): boolean {
    return !this.hasMiddleware;
  }

  public add(handlers: readonly unknown[]): void {
    this.layers.push(...handlers.map((handler) => MiddlewareStack.readMiddleware(handler)));
    this.hasMiddleware = true;
  }

  /** Bodies are read where the first parser was added: middleware before it sees none. */
  public addBodyReader(): void {
    if (!this.layers.includes(this.readBody)) this.layers.push(this.readBody);
  }

  public run(request: BunHttpRequest, response: BunHttpResponse, exits: MiddlewareExits): void {
    this.runFrom(0, request, response, exits);
  }

  private static readMiddleware(handler: unknown): RouteHandler {
    if (!MiddlewareStack.isFunction(handler)) {
      throw new UnsupportedFeatureError(`app.use() with a value of type ${typeof handler}`);
    }

    if (handler.length === MiddlewareStack.errorMiddlewareLength) {
      throw new UnsupportedFeatureError('Error middleware (four arguments)');
    }

    return handler;
  }

  private static isFunction(value: unknown): value is RouteHandler {
    return typeof value === 'function';
  }

  private runFrom(
    index: number,
    request: BunHttpRequest,
    response: BunHttpResponse,
    exits: MiddlewareExits,
  ): void {
    const layer = this.layers[index];

    if (layer === undefined) {
      exits.pass();

      return;
    }

    let hasPassed = false;

    const next = (error?: unknown): void => {
      if (Boolean(error) && error !== MiddlewareStack.skipRoute) {
        hasPassed = true;
        exits.stop(error);

        return;
      }

      // A second next() must not run the route twice, nor go on after an error
      if (hasPassed) return;

      hasPassed = true;
      this.runFrom(index + 1, request, response, exits);
    };

    try {
      const result = layer(request, response, next);

      // Not through next(): a rejection without a reason would let the request pass
      if (result !== undefined) void MiddlewareStack.watch(result, exits);
    } catch (error) {
      exits.fail(error);
    }
  }

  private static async watch(result: unknown, exits: MiddlewareExits): Promise<void> {
    try {
      await result;
    } catch (error) {
      exits.fail(error);
    }
  }
}
