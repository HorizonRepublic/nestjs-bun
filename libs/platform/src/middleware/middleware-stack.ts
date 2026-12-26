import type { BunHttpRequest } from '../adapters/bun-http-request.ts';
import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import type { PathMatcher } from '../router/path-matcher.ts';
import type { ErrorLayer, MiddlewareLayer, ReadBody } from '../types/middleware.ts';
import type { ErrorHandler, RouteHandler } from '../types/route.ts';
import type { Route } from '../types/router.ts';

/**
 * The middleware of an application, in the order it was added.
 *
 * Why: `forRoutes(Controller)` adds one layer per route of the controller,
 * so each route keeps a short list of the layers that can match its paths.
 */
export class MiddlewareStack {
  // (error, request, response, next), as Express tells error middleware apart
  private static readonly errorMiddlewareLength = 4;

  private readonly bodyReaders: ReadBody[] = [];
  private readonly layers: MiddlewareLayer[] = [];

  /** Error middleware, which only a failed request looks at. */
  public readonly errorLayers: ErrorLayer[] = [];
  private readonly layersByRoute = new Map<Route, readonly MiddlewareLayer[]>();
  private hasMiddleware = false;

  /** Then the adapter reads the body and calls the route itself, which is faster. */
  public get isEmpty(): boolean {
    return !this.hasMiddleware;
  }

  /** Whether no middleware can match a route, and none waits for its errors. */
  public isBeside(route: Route): boolean {
    if (this.handlesErrors) return false;

    return this.listFor(route).every(({ isBodyReader }) => isBodyReader);
  }

  /** The parsed body, for a request that meets no middleware; null when there is none to wait for. */
  public readBody(request: BunHttpRequest): Promise<unknown> | null {
    for (const readBody of this.bodyReaders) {
      const body = readBody(request);

      if (body !== null) return body;
    }

    return null;
  }

  /** Adds middleware for the paths of a matcher, or for every path without one. */
  public add(handlers: readonly unknown[], matcher: PathMatcher | null = null): void {
    for (const handler of handlers) this.addOne(MiddlewareStack.readMiddleware(handler), matcher);

    this.layersByRoute.clear();
    this.hasMiddleware = true;
  }

  private addOne(handler: RouteHandler | ErrorHandler, matcher: PathMatcher | null): void {
    if (MiddlewareStack.isErrorHandler(handler)) {
      this.errorLayers.push({ matcher, handler, position: this.layers.length });
    } else {
      this.layers.push({ matcher, handler, isBodyReader: false });
    }
  }

  /** Reads bodies here: middleware before it sees none. The handler is the same as a step. */
  public addBodyReader(readBody: ReadBody, handler: RouteHandler): void {
    this.bodyReaders.push(readBody);
    this.layers.push({ matcher: null, handler, isBodyReader: true });
    this.layersByRoute.clear();
  }

  /** The layers that may match a request of a route; all of them when no route took it. */
  public listFor(route: Route | null): readonly MiddlewareLayer[] {
    if (route === null) return this.layers;

    const known = this.layersByRoute.get(route);

    if (known !== undefined) return known;

    const layers = this.layers.filter(({ matcher }) => matcher?.mayMeet(route) ?? true);

    this.layersByRoute.set(route, layers);

    return layers;
  }

  /** Whether an error has anywhere to go before the exception filters. */
  public get handlesErrors(): boolean {
    return this.errorLayers.length > 0;
  }

  /** How many layers of the stack a request has behind it once it has got to one of them. */
  public countUpTo(layer: MiddlewareLayer): number {
    return this.layers.indexOf(layer) + 1;
  }

  private static readMiddleware(handler: unknown): RouteHandler | ErrorHandler {
    if (!MiddlewareStack.isFunction(handler)) {
      throw new UnsupportedFeatureError(`app.use() with a value of type ${typeof handler}`);
    }

    // It would replace the prototype of the request and the response, which a router leaves alone
    if (MiddlewareStack.isExpressApplication(handler)) {
      throw new UnsupportedFeatureError('A mounted Express application');
    }

    return handler;
  }

  // Also one within a router, as dashboards give it
  private static isExpressApplication(handler: object): boolean {
    if (typeof Reflect.get(handler, 'handle') !== 'function') return false;
    if (Reflect.has(handler, 'settings')) return true;

    const layers: unknown = Reflect.get(handler, 'stack');

    return (
      Array.isArray(layers) &&
      layers.some((layer) => {
        const inner: unknown = Reflect.get(Object(layer), 'handle');

        return typeof inner === 'function' && MiddlewareStack.isExpressApplication(inner);
      })
    );
  }

  private static isErrorHandler(handler: RouteHandler | ErrorHandler): handler is ErrorHandler {
    return handler.length === MiddlewareStack.errorMiddlewareLength;
  }

  private static isFunction(value: unknown): value is RouteHandler {
    return typeof value === 'function';
  }
}
