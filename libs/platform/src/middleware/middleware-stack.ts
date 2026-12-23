import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import type { PathMatcher } from '../router/path-matcher.ts';
import type { MiddlewareLayer } from '../types/middleware.ts';
import type { RouteHandler } from '../types/route.ts';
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

  /** Whether requests get their parsed body here. */
  public get readsBody(): boolean {
    return this.hasBodyReader;
  }

  /** Adds middleware for the paths of a matcher, or for every path without one. */
  public add(handlers: readonly unknown[], matcher: PathMatcher | null = null): void {
    const added = handlers.map((handler) => ({
      matcher,
      handler: MiddlewareStack.readMiddleware(handler),
    }));

    this.layers.push(...added);
    this.layersByRoute.clear();
    this.hasMiddleware = true;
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

  private static readMiddleware(handler: unknown): RouteHandler {
    if (!MiddlewareStack.isFunction(handler)) {
      throw new UnsupportedFeatureError(`app.use() with a value of type ${typeof handler}`);
    }

    // It would replace the prototype of the request and the response
    if (MiddlewareStack.isExpress(handler)) {
      throw new UnsupportedFeatureError('A mounted Express application or router');
    }

    if (handler.length === MiddlewareStack.errorMiddlewareLength) {
      throw new UnsupportedFeatureError('Error middleware (four arguments)');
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

  private static isFunction(value: unknown): value is RouteHandler {
    return typeof value === 'function';
  }
}
