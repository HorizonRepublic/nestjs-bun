import type { NestApplicationOptions, RequestMethod, VersioningOptions } from '@nestjs/common';
import { BadRequestException, StreamableFile } from '@nestjs/common';
import type { SecurityRequestHook, VersionValue } from '@nestjs/common/internal';
import { AbstractHttpAdapter } from '@nestjs/core';

import { InvalidJsonBodyError } from '../errors/invalid-json-body.error.ts';
import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import type { ListenCallback } from '../types/http-server.ts';
import type {
  BunServer,
  ErrorHandler,
  NativeMethod,
  NativeMethodHandlers,
  NativeRoutes,
  RouteHandler,
  RouteParams,
} from '../types/route.ts';
import { BunHttpRequest } from './bun-http-request.ts';
import { BunHttpResponse } from './bun-http-response.ts';
import { BunHttpServer } from './bun-http-server.ts';

type RouteMethods = Partial<Record<NativeMethod, RouteHandler>>;

const allMethods: readonly NativeMethod[] = [
  'GET',
  'POST',
  'PUT',
  'DELETE',
  'PATCH',
  'HEAD',
  'OPTIONS',
];

// Static segments and `:name` segments: what Bun.serve matches the way Nest does
const nativePath = /^\/$|^(?:\/(?::[A-Za-z_]\w*|[^/:*?{}()+]+))+$/;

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
  private readonly routes = new Map<string, RouteMethods>();
  private notFoundHandler: RouteHandler | null = null;
  private errorHandler: ErrorHandler | null = null;
  private parsesJsonBodies = false;

  public override initHttpServer(options: NestApplicationOptions): void {
    if (options.httpsOptions !== undefined) throw new UnsupportedFeatureError('httpsOptions');

    this.httpServer = new BunHttpServer({
      buildRoutes: (): NativeRoutes => this.buildNativeRoutes(),
      fetch: (request, server): Promise<Response> => this.handleUnmatched(request, server),
    });
  }

  public override get(pathOrHandler: string | RouteHandler, handler?: RouteHandler): void {
    this.register(['GET'], pathOrHandler, handler);
  }

  public override post(pathOrHandler: string | RouteHandler, handler?: RouteHandler): void {
    this.register(['POST'], pathOrHandler, handler);
  }

  public override put(pathOrHandler: string | RouteHandler, handler?: RouteHandler): void {
    this.register(['PUT'], pathOrHandler, handler);
  }

  public override delete(pathOrHandler: string | RouteHandler, handler?: RouteHandler): void {
    this.register(['DELETE'], pathOrHandler, handler);
  }

  public override patch(pathOrHandler: string | RouteHandler, handler?: RouteHandler): void {
    this.register(['PATCH'], pathOrHandler, handler);
  }

  public override head(pathOrHandler: string | RouteHandler, handler?: RouteHandler): void {
    this.register(['HEAD'], pathOrHandler, handler);
  }

  public override options(pathOrHandler: string | RouteHandler, handler?: RouteHandler): void {
    this.register(['OPTIONS'], pathOrHandler, handler);
  }

  public override all(pathOrHandler: string | RouteHandler, handler?: RouteHandler): void {
    this.register(allMethods, pathOrHandler, handler);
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
    return 'bun';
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
    } else if (isBinaryBody(body)) {
      response.sendBytes(body);
    } else if (isScalarBody(body)) {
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
    methods: readonly NativeMethod[],
    pathOrHandler: string | RouteHandler,
    handler: RouteHandler | undefined,
  ): void {
    const path = typeof pathOrHandler === 'string' ? pathOrHandler : '/';
    const routeHandler = typeof pathOrHandler === 'function' ? pathOrHandler : handler;

    if (routeHandler === undefined) return;

    if (!nativePath.test(path)) throw new UnsupportedFeatureError(`Route path "${path}"`);

    const routeMethods = this.routes.get(path) ?? {};

    for (const method of methods) {
      // Host and version filters chain several handlers on one route through next()
      if (routeMethods[method] !== undefined) {
        throw new UnsupportedFeatureError(`Several handlers for "${method} ${path}"`);
      }

      routeMethods[method] = routeHandler;
    }

    this.routes.set(path, routeMethods);
  }

  private buildNativeRoutes(): NativeRoutes {
    const nativeRoutes: NativeRoutes = {};

    for (const [path, routeMethods] of this.routes) {
      const nativeMethods: NativeMethodHandlers = {};

      for (const method of allMethods) {
        const handler = routeMethods[method];

        if (handler !== undefined) {
          nativeMethods[method] = (request, server): Promise<Response> =>
            this.handleRequest(handler, request, request.params, server);
        }
      }

      nativeRoutes[path] = nativeMethods;
    }

    return nativeRoutes;
  }

  private handleUnmatched(webRequest: Request, server: BunServer): Promise<Response> {
    if (this.notFoundHandler === null) return Promise.resolve(new Response(null, { status: 404 }));

    return this.handleRequest(this.notFoundHandler, webRequest, {}, server);
  }

  private async handleRequest(
    handler: RouteHandler,
    webRequest: Request,
    params: RouteParams,
    server: BunServer,
  ): Promise<Response> {
    const request = new BunHttpRequest(webRequest, params, server);
    const response = new BunHttpResponse();

    try {
      if (this.parsesJsonBodies && hasJsonBody(webRequest)) {
        request.body = await readJson(webRequest);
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
      sendServerError(response);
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
      sendServerError(response);

      return;
    }

    await this.errorHandler(error, request, response, () => {
      response.sendEmpty();
    });
  }
}

const sendServerError = (response: BunHttpResponse): void => {
  response.statusCode = 500;
  response.sendEmpty();
};

const isScalarBody = (body: unknown): body is string | number | boolean | bigint =>
  typeof body === 'string' ||
  typeof body === 'number' ||
  typeof body === 'boolean' ||
  typeof body === 'bigint';

const isBinaryBody = (body: unknown): body is Uint8Array | ArrayBuffer | DataView =>
  body instanceof Uint8Array || body instanceof ArrayBuffer || body instanceof DataView;

const hasJsonBody = (request: Request): boolean =>
  request.headers.get('content-type')?.startsWith('application/json') === true;

const readJson = async (request: Request): Promise<unknown> => {
  try {
    return await request.json();
  } catch (error) {
    throw new InvalidJsonBodyError(error);
  }
};
