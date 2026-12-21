import type { NestApplicationOptions, VersioningOptions } from '@nestjs/common';
import { BadRequestException, HttpStatus, RequestMethod, StreamableFile } from '@nestjs/common';
import type { SecurityRequestHook, VersionValue } from '@nestjs/common/internal';
import { AbstractHttpAdapter } from '@nestjs/core';

import { BodyParser } from '../body-parser/body-parser.ts';
import { InvalidAdapterOptionError } from '../errors/invalid-adapter-option.error.ts';
import { InvalidJsonBodyError } from '../errors/invalid-json-body.error.ts';
import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import { RoutePath } from '../router/route-path.ts';
import type { ListenCallback } from '../types/http-server.ts';
import type { BunAdapterOptions, QueryParser } from '../types/options.ts';
import type {
  BunServer,
  ErrorHandler,
  NativeMethod,
  NativeMethodHandlers,
  NativeRequestMethods,
  NativeRoutes,
  RouteHandler,
  RouteMethods,
  RouteParams,
} from '../types/route.ts';
import { BunHttpRequest } from './bun-http-request.ts';
import { BunHttpResponse } from './bun-http-response.ts';
import { BunHttpServer } from './bun-http-server.ts';
import { QueryString } from './utils/query.ts';
import { Reply } from './utils/reply.ts';

/**
 * NestJS HTTP adapter on `Bun.serve`.
 *
 * @example
 * const app = await NestFactory.create(AppModule, new BunAdapter());
 * await app.listen(3000);
 */
export class BunAdapter extends AbstractHttpAdapter<
  BunHttpServer,
  BunHttpRequest,
  BunHttpResponse
> {
  // What integrations read through getType() to branch on the platform
  private static readonly platformType = 'bun';

  // Where a handler registered without a path is mounted, as in Express
  private static readonly rootPath = '/';

  // Nest's methods that Bun.serve routes natively; the type ties each name to its value
  private static readonly nativeMethods: NativeRequestMethods = {
    GET: RequestMethod.GET,
    POST: RequestMethod.POST,
    PUT: RequestMethod.PUT,
    DELETE: RequestMethod.DELETE,
    PATCH: RequestMethod.PATCH,
    HEAD: RequestMethod.HEAD,
    OPTIONS: RequestMethod.OPTIONS,
  };

  private readonly parseQuery: QueryParser;
  private readonly routes = new Map<string, RouteMethods>();
  private notFoundHandler: RouteHandler | null = null;
  private errorHandler: ErrorHandler | null = null;
  private parsesJsonBodies = false;

  public constructor(options: BunAdapterOptions = {}) {
    super();

    // Chosen once, so the request path never branches on options
    this.parseQuery = BunAdapter.readQueryParser(options.querystringParser);
  }

  public override initHttpServer(options: NestApplicationOptions): void {
    if (options.httpsOptions !== undefined) throw new UnsupportedFeatureError('httpsOptions');

    this.httpServer = new BunHttpServer({
      buildRoutes: (): NativeRoutes => this.buildNativeRoutes(),
      fetch: (request, server): Promise<Response> => this.handleUnmatched(request, server),
    });
  }

  public override get(pathOrHandler: string | RouteHandler, handler?: RouteHandler): void {
    this.register([RequestMethod.GET], pathOrHandler, handler);
  }

  public override post(pathOrHandler: string | RouteHandler, handler?: RouteHandler): void {
    this.register([RequestMethod.POST], pathOrHandler, handler);
  }

  public override put(pathOrHandler: string | RouteHandler, handler?: RouteHandler): void {
    this.register([RequestMethod.PUT], pathOrHandler, handler);
  }

  public override delete(pathOrHandler: string | RouteHandler, handler?: RouteHandler): void {
    this.register([RequestMethod.DELETE], pathOrHandler, handler);
  }

  public override patch(pathOrHandler: string | RouteHandler, handler?: RouteHandler): void {
    this.register([RequestMethod.PATCH], pathOrHandler, handler);
  }

  public override head(pathOrHandler: string | RouteHandler, handler?: RouteHandler): void {
    this.register([RequestMethod.HEAD], pathOrHandler, handler);
  }

  public override options(pathOrHandler: string | RouteHandler, handler?: RouteHandler): void {
    this.register([RequestMethod.OPTIONS], pathOrHandler, handler);
  }

  public override all(pathOrHandler: string | RouteHandler, handler?: RouteHandler): void {
    this.register(Object.values(BunAdapter.nativeMethods), pathOrHandler, handler);
  }

  public override listen(
    port: string | number,
    hostnameOrCallback?: string | ListenCallback,
    callback?: ListenCallback,
  ): void {
    this.httpServer.listen(port, hostnameOrCallback, callback);
  }

  public override close(): Promise<void> {
    return new Promise((resolve) => {
      this.httpServer.close(() => {
        resolve();
      });
    });
  }

  public override getType(): string {
    return BunAdapter.platformType;
  }

  public isRouteOrderSensitive(): boolean {
    return false;
  }

  public override setErrorHandler(handler: ErrorHandler): void {
    this.errorHandler = handler;
  }

  public override setNotFoundHandler(handler: RouteHandler): void {
    this.notFoundHandler = handler;
  }

  public override registerParserMiddleware(_prefix?: string, rawBody?: boolean): void {
    if (rawBody === true) throw new UnsupportedFeatureError('rawBody');

    this.parsesJsonBodies = true;
  }

  public override mapException(error: unknown): unknown {
    if (error instanceof InvalidJsonBodyError) {
      return new BadRequestException(error.message, { cause: error });
    }

    return error;
  }

  public override getRequestHostname(request: BunHttpRequest): string | undefined {
    return request.hostname;
  }

  public override getRequestMethod(request: BunHttpRequest): string {
    return request.method;
  }

  public override getRequestUrl(request: BunHttpRequest): string {
    return request.originalUrl;
  }

  public override status(response: BunHttpResponse, statusCode: number): void {
    response.statusCode = statusCode;
  }

  public override reply(response: BunHttpResponse, body: unknown, statusCode?: number): void {
    if (statusCode !== undefined) response.statusCode = statusCode;

    if (body instanceof StreamableFile) throw new UnsupportedFeatureError('StreamableFile');

    if (body === null || body === undefined) {
      response.sendEmpty();
    } else if (Reply.isBinary(body)) {
      response.sendBytes(body);
    } else if (Reply.isScalar(body)) {
      response.sendText(String(body));
    } else {
      response.sendJson(body);
    }
  }

  public override end(response: BunHttpResponse, message?: string): void {
    if (message === undefined) {
      response.sendEmpty();
    } else {
      response.sendText(message);
    }
  }

  public override redirect(response: BunHttpResponse, statusCode: number, url: string): void {
    response.redirect(statusCode, url);
  }

  public override isHeadersSent(response: BunHttpResponse): boolean {
    return response.headersSent;
  }

  public override getHeader(response: BunHttpResponse, name: string): string | null {
    return response.getHeader(name);
  }

  public override setHeader(response: BunHttpResponse, name: string, value: string): void {
    response.setHeader(name, value);
  }

  public override appendHeader(response: BunHttpResponse, name: string, value: string): void {
    response.appendHeader(name, value);
  }

  public override use(): never {
    throw new UnsupportedFeatureError('Middleware (app.use())');
  }

  public override createMiddlewareFactory(_requestMethod: RequestMethod): never {
    throw new UnsupportedFeatureError('Middleware (MiddlewareConsumer)');
  }

  public override registerSecurityHook(_hook: SecurityRequestHook<BunHttpRequest>): never {
    throw new UnsupportedFeatureError('Security headers and CSRF protection');
  }

  public override enableCors(): never {
    throw new UnsupportedFeatureError('CORS');
  }

  public override useStaticAssets(): never {
    throw new UnsupportedFeatureError('Static assets');
  }

  public override setViewEngine(): never {
    throw new UnsupportedFeatureError('View engines');
  }

  public override render(): never {
    throw new UnsupportedFeatureError('View rendering');
  }

  public override applyVersionFilter(
    _handler: RouteHandler,
    _version: VersionValue,
    _versioningOptions: VersioningOptions,
  ): never {
    throw new UnsupportedFeatureError('Header, media type and custom versioning');
  }

  private register(
    methods: readonly RequestMethod[],
    pathOrHandler: string | RouteHandler,
    handler: RouteHandler | undefined,
  ): void {
    const path = typeof pathOrHandler === 'string' ? pathOrHandler : BunAdapter.rootPath;
    const routeHandler = typeof pathOrHandler === 'function' ? pathOrHandler : handler;

    if (routeHandler === undefined) return;

    // Paths Bun.serve cannot match like Nest need the JavaScript router of a later step
    if (!RoutePath.canExpand(path)) throw new UnsupportedFeatureError(`Route path "${path}"`);

    const variants = RoutePath.expand(path);

    if (!variants.every((variant) => RoutePath.isNative(variant))) {
      throw new UnsupportedFeatureError(`Route path "${path}"`);
    }

    const nativePaths = variants.map((variant) => RoutePath.toNative(variant));
    const names = methods.map((method) => BunAdapter.readNativeMethod(method));

    // Every variant is checked before any is stored, so a failed registration leaves no part behind
    for (const nativePath of nativePaths) {
      BunAdapter.assertFree(this.routes.get(nativePath), names, nativePath);
    }

    for (const nativePath of nativePaths) {
      const routeMethods: RouteMethods = this.routes.get(nativePath) ?? new Map();

      for (const name of names) routeMethods.set(name, routeHandler);

      this.routes.set(nativePath, routeMethods);
    }
  }

  private static readNativeMethod(method: RequestMethod): NativeMethod {
    const name = RequestMethod[method];

    if (!BunAdapter.isNativeMethod(name)) throw new UnsupportedFeatureError(`Method ${name}`);

    return name;
  }

  // Host and version filters chain several handlers on one route through next()
  private static assertFree(
    routeMethods: RouteMethods | undefined,
    names: readonly NativeMethod[],
    path: string,
  ): void {
    const taken = names.find((name) => routeMethods?.has(name) === true);

    if (taken !== undefined) {
      throw new UnsupportedFeatureError(`Several handlers for "${taken} ${path}"`);
    }
  }

  private static readQueryParser(parser: unknown): QueryParser {
    if (parser === undefined) return (query) => QueryString.parseRequestQuery(query);

    if (typeof parser !== 'function') {
      throw new InvalidAdapterOptionError(
        'querystringParser',
        `got ${typeof parser}`,
        'a function that takes the query string',
      );
    }

    return (query) => parser(query);
  }

  private static isNativeMethod(name: string): name is NativeMethod {
    return Object.hasOwn(BunAdapter.nativeMethods, name);
  }

  private buildNativeRoutes(): NativeRoutes {
    const nativeRoutes: NativeRoutes = {};

    for (const [path, routeMethods] of this.routes) {
      const nativeMethods: NativeMethodHandlers = {};

      for (const [method, handler] of routeMethods) {
        nativeMethods[method] = (request, server): Promise<Response> =>
          this.handleRequest(handler, request, request.params, server);
      }

      nativeRoutes[path] = nativeMethods;
    }

    return nativeRoutes;
  }

  private handleUnmatched(webRequest: Request, server: BunServer): Promise<Response> {
    if (this.notFoundHandler === null) {
      return Promise.resolve(new Response(null, { status: HttpStatus.NOT_FOUND }));
    }

    return this.handleRequest(this.notFoundHandler, webRequest, {}, server);
  }

  private async handleRequest(
    handler: RouteHandler,
    webRequest: Request,
    params: RouteParams,
    server: BunServer,
  ): Promise<Response> {
    const request = new BunHttpRequest(webRequest, params, server, this.parseQuery);
    const response = new BunHttpResponse();

    try {
      if (this.parsesJsonBodies && BodyParser.hasJsonBody(webRequest)) {
        request.body = await BodyParser.readJson(webRequest);
      }

      await handler(request, response, (error) => {
        void this.continueAfter(error, request, response);
      });
    } catch (error) {
      await this.handleError(error, request, response);
    }

    return response.takeResult();
  }

  private async continueAfter(
    error: unknown,
    request: BunHttpRequest,
    response: BunHttpResponse,
  ): Promise<void> {
    try {
      await (error === undefined
        ? this.handleNotFound(request, response)
        : this.handleError(error, request, response));
    } catch {
      // A failing continuation would otherwise leave the request without a response
      response.sendServerError();
    }
  }

  private async handleNotFound(request: BunHttpRequest, response: BunHttpResponse): Promise<void> {
    await this.notFoundHandler?.(request, response, () => {
      response.sendEmpty();
    });
  }

  private async handleError(
    error: unknown,
    request: BunHttpRequest,
    response: BunHttpResponse,
  ): Promise<void> {
    if (this.errorHandler === null) {
      response.sendServerError();

      return;
    }

    await this.errorHandler(error, request, response, () => {
      response.sendEmpty();
    });
  }
}
