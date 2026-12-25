import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import type { PathMatcher } from '../router/path-matcher.ts';
import type { ErrorLayer, MiddlewareLayer } from '../types/middleware.ts';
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

  private readonly bodyReader: MiddlewareLayer;
  private readonly layers: MiddlewareLayer[] = [];

  /** Error middleware, which only a failed request looks at. */
  public readonly errorLayers: ErrorLayer[] = [];
  private readonly layersByRoute = new Map<Route, readonly MiddlewareLayer[]>();
  private hasMiddleware = false;
  private hasBodyReader = false;

  public constructor(readBody: RouteHandler) {
    this.bodyReader = { matcher: null, handler: readBody };
  }

  /** Then the adapter reads the body and calls the route itself, which is faster. */
  public get isEmpty(): boolean {
    return !this.hasMiddleware;
  }

  /** Whether no middleware can match a route, and none waits for its errors. */
  public isBeside(route: Route): boolean {
    if (this.handlesErrors) return false;

    return this.listFor(route).every((layer) => layer === this.bodyReader);
  }

  /** Whether requests get their parsed body here. */
  public get readsBody(): boolean {
    return this.hasBodyReader;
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
      this.layers.push({ matcher, handler });
    }
  }

  /** Bodies are read where the first parser was added: middleware before it sees none. */
  public addBodyReader(): void {
    this.hasBodyReader = true;
    this.layers.push(this.bodyReader);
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

    // It would replace the prototype of the request and the response
    if (MiddlewareStack.isExpress(handler)) {
      throw new UnsupportedFeatureError('A mounted Express application or router');
    }

    return handler;
  }

  // An application has settings, a router a stack of layers
  private static isExpress(handler: RouteHandler): boolean {
    return (
      typeof Reflect.get(handler, 'handle') === 'function' &&
      (Reflect.has(handler, 'settings') || Reflect.has(handler, 'stack'))
    );
  }

  private static isErrorHandler(handler: RouteHandler | ErrorHandler): handler is ErrorHandler {
    return handler.length === MiddlewareStack.errorMiddlewareLength;
  }

  private static isFunction(value: unknown): value is RouteHandler {
    return typeof value === 'function';
  }
}
