import type {
  CorsOptions,
  CorsOptionsDelegate,
  NestApplicationOptions,
  VersioningOptions,
} from '@nestjs/common';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Logger,
  RequestMethod,
  StreamableFile,
} from '@nestjs/common';
import { SSE_METADATA } from '@nestjs/common/internal';
import type {
  RouteMatchingOptions,
  SecurityRequestHook,
  VersionValue,
} from '@nestjs/common/internal';
import { AbstractHttpAdapter } from '@nestjs/core';
import { LegacyRouteConverter } from '@nestjs/core/internal';

import { BodyParsers } from '../body-parser/body-parsers.ts';
import { BodyReader } from '../body-parser/body-reader.ts';
import { InvalidAdapterOptionError } from '../errors/invalid-adapter-option.error.ts';
import { MalformedPathError } from '../errors/malformed-path.error.ts';
import { RequestBodyError } from '../errors/request-body.error.ts';
import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import { CallbackOnce } from '../middleware/callback-once.ts';
import { CorsPolicy } from '../middleware/cors-policy.ts';
import { MiddlewareRun } from '../middleware/middleware-run.ts';
import { MiddlewareStack } from '../middleware/middleware-stack.ts';
import { PathMatcher } from '../router/path-matcher.ts';
import { RouteLadder } from '../router/route-ladder.ts';
import { RoutePath } from '../router/route-path.ts';
import { RouteTable } from '../router/route-table.ts';
import type {
  BunBodyParserOptionsMap,
  BunBodyParserType,
  FormParser,
} from '../types/body-parser.ts';
import type { CorsCallback } from '../types/cors.ts';
import type { ListenCallback } from '../types/http-server.ts';
import type { BunAdapterOptions, QueryParser } from '../types/options.ts';
import type { RequestSettings } from '../types/request.ts';
import type { HeaderValue } from '../types/response.ts';
import type {
  BunServer,
  ErrorHandler,
  NativeRoutes,
  NextFunction,
  RouteHandler,
} from '../types/route.ts';
import type { FirstHandler, LadderRung, RouteMatch, RungParams } from '../types/router.ts';
import { BunHttpRequest } from './bun-http-request.ts';
import { BunHttpResponse } from './bun-http-response.ts';
import { BunHttpServer } from './bun-http-server.ts';
import { FileReply } from './file-reply.ts';
import { HttpErrors } from './utils/http-errors.ts';
import { HttpHeader } from './utils/http-header.ts';
import { MediaType } from './utils/media-type.ts';
import { QueryString } from './utils/query.ts';
import { Reply } from './utils/reply.ts';
import { TimeLimits } from './utils/time-limits.ts';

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

  private static readonly lowestErrorStatus: number = HttpStatus.BAD_REQUEST;

  private static readonly knownOptions: Readonly<Record<keyof BunAdapterOptions, true>> = {
    querystringParser: true,
    maxParamLength: true,
    maxPathSegments: true,
    shutdownTimeout: true,
    idleTimeout: true,
    bodyTimeout: true,
  };

  // Where a handler registered without a path is mounted, as in Express
  private static readonly rootPath = '/';

  // Its target is a host, whatever it looks like; Node closes such a connection
  private static readonly connectMethod = 'CONNECT';

  // Nest marks a path without its sub-paths with it: "/api$"
  private static readonly exactPathEnd = '$';
  private static readonly paramTooLongMessage = 'Route parameter too long';

  // next('router') skips the other routes, as in Express; next('route') is a plain next()
  private static readonly skipRouter = 'router';
  private static readonly skipRoute = 'route';

  // What all() registers: every method Nest names, as the table takes any method
  private static readonly everyMethod: readonly RequestMethod[] = Object.values(
    RequestMethod,
  ).filter(
    (value): value is RequestMethod => typeof value === 'number' && value !== RequestMethod.ALL,
  );

  // The fetch fallback has no rung, so nothing shows its raw segments
  private static readonly noParams: RungParams = {};

  private readonly logger = new Logger(BunAdapter.name);
  private readonly settings: RequestSettings;
  private readonly table: RouteTable;
  private readonly bodyParsers = new BodyParsers();
  private readonly middleware = new MiddlewareStack((request, _response, next) =>
    this.readBody(request, next),
  );
  private readonly maxPathSegments: number;
  private readonly shutdownTimeout: number;
  private securityHook: SecurityRequestHook<BunHttpRequest> | null = null;
  private notFoundHandler: RouteHandler | null = null;
  private errorHandler: ErrorHandler | null = null;

  public constructor(options: BunAdapterOptions = {}) {
    super();
    BunAdapter.assertKnownOptions(options);

    // Chosen once, so the request path never branches on options
    this.settings = {
      parseQuery: BunAdapter.readQueryParser(options.querystringParser),
      limits: new TimeLimits(options),
    };

    this.table = new RouteTable(BunAdapter.readMaxParamLength(options.maxParamLength));
    this.maxPathSegments = BunAdapter.readMaxPathSegments(options.maxPathSegments);
    this.shutdownTimeout = BunAdapter.readShutdownTimeout(options.shutdownTimeout);
  }

  // Without types, or from NodeAdapter: a "trustProxy" that does nothing would be a security hole
  private static assertKnownOptions(options: BunAdapterOptions): void {
    for (const [name, value] of Object.entries(options)) {
      if (value === undefined || Object.hasOwn(BunAdapter.knownOptions, name)) continue;

      throw new UnsupportedFeatureError(`The option "${name}"`);
    }
  }

  public override initHttpServer(options: NestApplicationOptions): void {
    if (options.httpsOptions !== undefined) throw new UnsupportedFeatureError('httpsOptions');

    if (options.return503OnClosing === true) {
      throw new UnsupportedFeatureError('return503OnClosing');
    }

    this.httpServer = new BunHttpServer({
      limits: this.settings.limits,
      shutdownTimeout: options.forceCloseConnections === true ? 0 : this.shutdownTimeout,
      readMaxBodySize: (): number => this.bodyParsers.highestLimit,
      buildRoutes: (): NativeRoutes => this.buildRoutes(),
      fetch: (request, server): Promise<Response> =>
        this.handleTable(request, server, null, BunAdapter.noParams),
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
    this.register(BunAdapter.everyMethod, pathOrHandler, handler);
  }

  public override search(pathOrHandler: string | RouteHandler, handler?: RouteHandler): void {
    this.register([RequestMethod.SEARCH], pathOrHandler, handler);
  }

  public override query(pathOrHandler: string | RouteHandler, handler?: RouteHandler): void {
    this.register([RequestMethod.QUERY], pathOrHandler, handler);
  }

  public override propfind(pathOrHandler: string | RouteHandler, handler?: RouteHandler): void {
    this.register([RequestMethod.PROPFIND], pathOrHandler, handler);
  }

  public override proppatch(pathOrHandler: string | RouteHandler, handler?: RouteHandler): void {
    this.register([RequestMethod.PROPPATCH], pathOrHandler, handler);
  }

  public override mkcol(pathOrHandler: string | RouteHandler, handler?: RouteHandler): void {
    this.register([RequestMethod.MKCOL], pathOrHandler, handler);
  }

  public override copy(pathOrHandler: string | RouteHandler, handler?: RouteHandler): void {
    this.register([RequestMethod.COPY], pathOrHandler, handler);
  }

  public override move(pathOrHandler: string | RouteHandler, handler?: RouteHandler): void {
    this.register([RequestMethod.MOVE], pathOrHandler, handler);
  }

  public override lock(pathOrHandler: string | RouteHandler, handler?: RouteHandler): void {
    this.register([RequestMethod.LOCK], pathOrHandler, handler);
  }

  public override unlock(pathOrHandler: string | RouteHandler, handler?: RouteHandler): void {
    this.register([RequestMethod.UNLOCK], pathOrHandler, handler);
  }

  public override listen(
    port: string | number | undefined,
    ...options: readonly (string | number | ListenCallback | undefined)[]
  ): void {
    this.httpServer.listen(port, ...options);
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

  /** "/files/*" of earlier Nest versions becomes "/files/{*path}", with a warning. */
  public override normalizePath(path: string): string {
    return LegacyRouteConverter.tryConvert(path);
  }

  public isRouteOrderSensitive(): boolean {
    return false;
  }

  /** How the router reads paths, so `exclude()` leaves out exactly what the route serves. */
  public getRouteMatchingOptions(): RouteMatchingOptions {
    return {
      caseSensitive: true,
      ignoreTrailingSlash: true,
      maxParamLength: this.table.maxParamLength,
    };
  }

  public override setErrorHandler(handler: ErrorHandler): void {
    this.errorHandler = handler;
  }

  public override setNotFoundHandler(handler: RouteHandler): void {
    this.notFoundHandler = handler;
  }

  public override registerParserMiddleware(_prefix?: string, rawBody = false): void {
    if (!this.bodyParsers.has('json')) this.useBodyParser('json', rawBody);
    if (!this.bodyParsers.has('urlencoded')) this.useBodyParser('urlencoded', rawBody);
  }

  /** What `app.useBodyParser(type, options, parseForm)` calls. */
  public useBodyParser<Type extends BunBodyParserType>(
    type: Type,
    rawBody: boolean,
    options: BunBodyParserOptionsMap[Type] = {},
    parseForm?: FormParser,
  ): this {
    this.bodyParsers.add(type, options, rawBody, parseForm);
    this.middleware.addBodyReader();

    return this;
  }

  public override mapException(error: unknown): unknown {
    const isBadRequest =
      error instanceof MalformedPathError ||
      (error instanceof RequestBodyError && error.statusCode === HttpStatus.BAD_REQUEST);

    if (isBadRequest) return new BadRequestException(error.message, { cause: error });

    if (error instanceof RequestBodyError) {
      return new HttpException(error.message, error.statusCode, { cause: error });
    }

    if (HttpErrors.isClientError(error)) {
      // Its author marked the message as not for the client
      const message = error.expose ? error.message : Reply.nameStatus(error.statusCode);

      return new HttpException(message, error.statusCode, { cause: error });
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

    if (body instanceof StreamableFile) {
      new FileReply(body, response).send();

      return;
    }

    if (body === null || body === undefined) {
      response.end();
    } else if (Reply.isBinary(body)) {
      response.send(body);
    } else if (Reply.isScalar(body)) {
      response.send(String(body));
    } else {
      BunAdapter.replyObject(response, body, statusCode);
    }
  }

  private static replyObject(response: BunHttpResponse, body: object, statusCode = 0): void {
    const isFailed = response.statusCode >= BunAdapter.lowestErrorStatus;
    const contentType = response.getHeader(HttpHeader.contentType);

    // The handler may have set text/html before it failed, and errors often quote the request
    if (
      typeof contentType === 'string' &&
      !MediaType.isJson(contentType) &&
      Math.max(statusCode, Reply.readStatus(body)) >= BunAdapter.lowestErrorStatus
    ) {
      response.removeHeader(HttpHeader.contentType);
    }

    response.json(
      isFailed && body instanceof Error ? Reply.describeStatus(response.statusCode) : body,
    );
  }

  public override end(response: BunHttpResponse, message?: string): void {
    response.end(message);
  }

  public override redirect(response: BunHttpResponse, statusCode: number, url: string): void {
    response.redirect(statusCode, url);
  }

  public override isHeadersSent(response: BunHttpResponse): boolean {
    return response.headersSent;
  }

  public override getHeader(
    response: BunHttpResponse,
    name: string,
  ): string | string[] | undefined {
    return response.getHeader(name);
  }

  public override setHeader(response: BunHttpResponse, name: string, value: HeaderValue): void {
    response.set(name, value);
  }

  public override appendHeader(response: BunHttpResponse, name: string, value: HeaderValue): void {
    response.appendHeader(name, value);
  }

  /** Runs functions before the routes, also when none matches; below one path or a list of them. */
  public override use(...args: readonly unknown[]): void {
    const [first, ...handlers] = args;
    const paths = [first].flat(Infinity);

    // An empty list names no path, so its middleware runs for all of them
    if (paths.length > 0 && paths.every((path) => typeof path === 'string')) {
      const isRoot = first === '' || first === BunAdapter.rootPath;

      this.middleware.add(handlers.flat(), isRoot ? null : new PathMatcher(paths, true));
    } else {
      this.middleware.add(args.flat());
    }
  }

  /** What `consumer.apply(...).forRoutes(...)` registers each of its paths with. */
  public override createMiddlewareFactory(
    requestMethod: RequestMethod,
  ): (path: string, handler: unknown) => void {
    // A path given as a plain string has no method (-1) and covers what is below it
    const coversSubPaths = !(requestMethod in RequestMethod);

    return (path, handler) => {
      const isExact = path.endsWith(BunAdapter.exactPathEnd);
      const plainPath = this.normalizePath(isExact ? path.slice(0, -1) : path);

      const isMount = coversSubPaths && !isExact;

      // Null for "/", which leaves the URL as it is
      const matcher =
        isMount && plainPath === BunAdapter.rootPath ? null : new PathMatcher([plainPath], isMount);

      this.middleware.add([handler], matcher);
    };
  }

  /** Runs before everything else, also for a request no route takes. */
  public override registerSecurityHook(hook: SecurityRequestHook<BunHttpRequest>): void {
    this.securityHook = hook;
  }

  public override setOnRequestHook(): never {
    throw new UnsupportedFeatureError('The request hook of the adapter');
  }

  public override setOnResponseHook(): never {
    throw new UnsupportedFeatureError('The response hook of the adapter');
  }

  /** Takes its place among the middleware: what is added before it sees no CORS headers. */
  public override enableCors(options?: CorsOptions | CorsOptionsDelegate<BunHttpRequest>): void {
    if (typeof options !== 'function') {
      const policy = new CorsPolicy(options);

      this.use((request: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
        policy.apply(request, response, next);
      });

      return;
    }

    this.use((request: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
      const answer: CorsCallback<CorsOptions> = (error, chosen) => {
        if (error) next(error);
        else new CorsPolicy(chosen).apply(request, response, next);
      };

      CallbackOnce.run(options, request, answer);
    });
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

    if (Reflect.getMetadata(SSE_METADATA, routeHandler) === true) {
      throw new UnsupportedFeatureError('Server-sent events (@Sse())');
    }

    // Past six groups NodeAdapter falls back to path-to-regexp, not ported yet
    if (!RoutePath.canExpand(path)) throw new UnsupportedFeatureError(`Route path "${path}"`);

    const names = methods.map((method) => RequestMethod[method]);
    const variants = RoutePath.expand(path);

    // Refused here rather than answered 404 on every request
    if (!variants.some((variant) => RoutePath.isReachable(variant, this.maxPathSegments))) {
      throw new UnsupportedFeatureError(
        `Route path "${path}" with an empty segment or more than maxPathSegments (${this.maxPathSegments})`,
      );
    }

    this.table.add(names, variants, routeHandler);
  }

  private static readQueryParser(parser: unknown): QueryParser {
    if (parser === undefined) return (query) => QueryString.parseRequestQuery(query);

    if (typeof parser !== 'function') {
      throw new InvalidAdapterOptionError(
        'querystringParser',
        parser,
        'a function that takes the query string',
      );
    }

    return (query) => parser(query);
  }

  private static readMaxParamLength(length: unknown): number {
    if (length === undefined) return RouteTable.defaultMaxParamLength;

    // As NodeAdapter checks it: NaN and anything below 1 would reject every parameter
    if (typeof length !== 'number' || !(length >= 1)) {
      throw new InvalidAdapterOptionError('maxParamLength', length, 'a number greater than 0');
    }

    return length;
  }

  private static readShutdownTimeout(timeout: unknown): number {
    if (timeout === undefined) return BunHttpServer.defaultShutdownTimeout;

    if (typeof timeout !== 'number' || !(timeout >= 0)) {
      throw new InvalidAdapterOptionError(
        'shutdownTimeout',
        timeout,
        'milliseconds from 0, or Infinity',
      );
    }

    return timeout;
  }

  private static readMaxPathSegments(count: unknown): number {
    if (count === undefined) return RouteLadder.defaultMaxPathSegments;

    const isCount =
      typeof count === 'number' &&
      Number.isInteger(count) &&
      count >= 1 &&
      count <= RouteLadder.highestMaxPathSegments;

    if (!isCount) {
      throw new InvalidAdapterOptionError(
        'maxPathSegments',
        count,
        `an integer from 1 to ${RouteLadder.highestMaxPathSegments}`,
      );
    }

    return count;
  }

  // Every request reaches the table; Bun.serve matches the rungs only for raw segments
  private buildRoutes(): NativeRoutes {
    const routes: NativeRoutes = {};

    for (const rung of RouteLadder.listRungs(this.maxPathSegments)) {
      routes[rung.path] = (request, server): Promise<Response> =>
        this.handleTable(request, server, rung, request.params);
    }

    return routes;
  }

  // Without a rung Bun.serve may have normalized the URL unseen, so it is a 404
  private handleTable(
    webRequest: Request,
    server: BunServer,
    rung: LadderRung | null,
    params: RungParams,
  ): Promise<Response> {
    return this.handleRequest(this.lookUp(webRequest, rung, params), webRequest, server);
  }

  // A path the table cannot decode or route still goes through Nest's exception layer
  private lookUp(webRequest: Request, rung: LadderRung | null, params: RungParams): FirstHandler {
    try {
      const target = BunHttpRequest.readTarget(webRequest.url);
      const path = BunHttpRequest.cutQuery(target);

      // NodeAdapter answers 400 before it looks for a route
      RouteTable.assertDecodable(target, path);

      // NodeAdapter routes the raw target, which a normalized URL may no longer be
      const isPath = webRequest.method !== BunAdapter.connectMethod;

      if (!isPath || rung === null || RouteLadder.wasNormalized(path, rung, params)) {
        return { ...this.buildNotFound(), skipsMiddleware: true };
      }

      return this.findRoute(webRequest.method, path);
    } catch (error) {
      return {
        handler: () => Promise.reject(error),
        params: {},
        entry: null,
        skipsMiddleware: true,
      };
    }
  }

  private static answerParamTooLong(this: void): never {
    throw new HttpException(BunAdapter.paramTooLongMessage, HttpStatus.URI_TOO_LONG);
  }

  private findRoute(method: string, path: string): FirstHandler {
    const match = this.table.lookup(method, path);

    if (match === RouteTable.paramTooLong) {
      return { handler: BunAdapter.answerParamTooLong, params: {}, entry: null };
    }

    return match ?? this.buildNotFound();
  }

  // A new one each time: middleware may write to the params
  private buildNotFound(): FirstHandler {
    return {
      handler: (request, response): Promise<void> => this.handleNotFound(request, response),
      params: {},
      entry: null,
    };
  }

  // The route of the URL and method that middleware left on the request
  private followRequest(first: FirstHandler, request: BunHttpRequest, path: string): FirstHandler {
    const isSame = request.url === request.originalUrl && request.method === request.originalMethod;

    return isSame ? first : this.findRoute(request.method, path);
  }

  // The answer goes out once it is sent, even when the handler still has work to do
  private handleRequest(
    first: FirstHandler,
    webRequest: Request,
    server: BunServer,
  ): Promise<Response> {
    const request = new BunHttpRequest(webRequest, first.params, server, this.settings);
    const result = request.res.takeResult();

    void this.run(first, request, request.res, server);

    return result;
  }

  private async run(
    first: FirstHandler,
    request: BunHttpRequest,
    response: BunHttpResponse,
    server: BunServer,
  ): Promise<void> {
    let rest: Iterator<RouteMatch, void> | null = null;
    let current = first;
    let currentPath: string | null = null;

    // An error ends routing for good: a next() after it must not reach another route
    let isOver = false;

    const endRouting = (): void => {
      isOver = true;
    };

    const next = (error?: unknown): void => {
      if (isOver) return;

      isOver = BunAdapter.endsRouting(error);
      rest ??= this.listRest(current, request, currentPath);
      void this.continueAfter(error, request, response, rest, next, endRouting);
    };

    try {
      this.limitTime(request.webRequest, server);
      this.runSecurityHook(request, response);

      if (!this.middleware.isEmpty && first.skipsMiddleware !== true) {
        new MiddlewareRun(this.middleware, first.entry?.route ?? null, request, response, {
          pass: (path): void => {
            // One that failed after its next() has already been answered
            if (isOver) return;

            // As method-override does: a GET that became a POST has not been checked as one
            if (request.method !== request.originalMethod) this.runSecurityHook(request, response);

            // Middleware saw the parameters of its own path
            current = this.followRequest(first, request, path);
            currentPath = path;
            request.params = current.params;
            void this.runNext(current.handler, request, response, next, endRouting);
          },
          stop: next,
          fail: (error): void => {
            if (isOver) return;

            endRouting();
            void this.handleError(error, request, response);
          },
        }).start();

        return;
      }

      const body = this.bodyParsers.read(request);

      // Only a request with a body pays for an await
      if (body !== null) request.body = await body;

      await first.handler(request, response, next);
    } catch (error) {
      endRouting();
      await this.handleError(error, request, response);
    }
  }

  // Bun lifts the limit itself once a body is in; before that a silent client must not stay
  private limitTime(request: Request, server: BunServer): void {
    const { limits } = this.settings;

    server.timeout(request, BodyReader.isExpected(request) ? limits.body : TimeLimits.none);
  }

  private runSecurityHook(request: BunHttpRequest, response: BunHttpResponse): void {
    const rejection = this.securityHook?.(request, response);

    if (rejection !== undefined) throw rejection;
  }

  // The body as a step of the middleware; no promise for a request without one
  private readBody(request: BunHttpRequest, next: NextFunction): Promise<void> | undefined {
    const body = this.bodyParsers.read(request);

    if (body !== null) return BunAdapter.passBody(body, request, next);

    next();

    return undefined;
  }

  private static async passBody(
    body: Promise<unknown>,
    request: BunHttpRequest,
    next: NextFunction,
  ): Promise<void> {
    request.body = await body;
    next();
  }

  private listRest(
    { entry }: FirstHandler,
    request: BunHttpRequest,
    path: string | null,
  ): Iterator<RouteMatch, void> {
    if (entry === null) return [].values();

    return this.table.listRest(
      request.method,
      path ?? BunHttpRequest.cutQuery(request.originalUrl),
      entry,
    );
  }

  private async continueAfter(
    error: unknown,
    request: BunHttpRequest,
    response: BunHttpResponse,
    rest: Iterator<RouteMatch, void>,
    next: NextFunction,
    endRouting: () => void,
  ): Promise<void> {
    try {
      const isOver = BunAdapter.endsRouting(error);

      if (isOver && error !== BunAdapter.skipRouter) {
        await this.handleError(error, request, response);

        return;
      }

      const match = isOver ? undefined : rest.next().value;

      if (match === undefined) {
        await this.handleNotFound(request, response);
      } else {
        request.params = match.params;
        await this.runNext(match.handler, request, response, next, endRouting);
      }
    } catch (failure) {
      this.failRequest(failure, response);
    }
  }

  // As in Express, a falsy value is no error: callbacks pass on their null
  private static endsRouting(error: unknown): boolean {
    return Boolean(error) && error !== BunAdapter.skipRoute;
  }

  private async runNext(
    handler: RouteHandler,
    request: BunHttpRequest,
    response: BunHttpResponse,
    next: NextFunction,
    endRouting: () => void,
  ): Promise<void> {
    try {
      await handler(request, response, next);
    } catch (error) {
      endRouting();
      await this.handleError(error, request, response);
    }
  }

  private async handleNotFound(request: BunHttpRequest, response: BunHttpResponse): Promise<void> {
    if (this.notFoundHandler === null) {
      response.statusCode = HttpStatus.NOT_FOUND;
      response.end();

      return;
    }

    await this.notFoundHandler(request, response, () => {
      response.end();
    });
  }

  private async handleError(
    error: unknown,
    request: BunHttpRequest,
    response: BunHttpResponse,
  ): Promise<void> {
    // Express swapped its prototype, so a filter could only fail and hide the error
    if (!(response instanceof BunHttpResponse)) {
      this.failRequest(error, response);

      return;
    }

    if (this.errorHandler === null) {
      BunHttpResponse.abandon(response);

      return;
    }

    try {
      await this.errorHandler(error, request, response, () => {
        response.end();
      });
    } catch (failure) {
      this.failRequest(failure, response);
    }
  }

  // Without this, a failing filter would leave the request unanswered and the log empty
  private failRequest(failure: unknown, response: BunHttpResponse): void {
    this.logger.error(failure);
    BunHttpResponse.abandon(response);
  }
}
