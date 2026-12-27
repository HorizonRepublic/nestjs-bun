import { METHODS } from 'node:http';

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
  NotFoundException,
  RequestMethod,
  StreamableFile,
} from '@nestjs/common';
import type {
  RouteInfo,
  RouteMatchingOptions,
  SecurityRequestHook,
  VersionValue,
} from '@nestjs/common/internal';
import { AbstractHttpAdapter } from '@nestjs/core';
import { LegacyRouteConverter } from '@nestjs/core/internal';

import { BodyParsers } from '../body-parser/body-parsers.ts';
import { BodyReader } from '../body-parser/body-reader.ts';
import { FailedCallbackError } from '../errors/failed-callback.error.ts';
import { MalformedPathError } from '../errors/malformed-path.error.ts';
import { ParamTooLongError } from '../errors/param-too-long.error.ts';
import { RequestBodyError } from '../errors/request-body.error.ts';
import { SendFileError } from '../errors/send-file.error.ts';
import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import { InjectChain } from '../inject/inject-chain.ts';
import { CorsPolicy } from '../middleware/cors-policy.ts';
import { AdapterMethods } from '../nest/adapter-methods.ts';
import { FastifyDecorators } from '../nest/fastify-decorators.ts';
import { RouteFactory } from '../nest/route-factory.ts';
import { NextSignal } from '../router/next-signal.ts';
import { PathMatcher } from '../router/path-matcher.ts';
import { RequestRouter } from '../router/request-router.ts';
import { RequestTarget } from '../router/request-target.ts';
import { RouteLadder } from '../router/route-ladder.ts';
import { RoutePath } from '../router/route-path.ts';
import { VersionFilter } from '../router/version-filter.ts';
import type { NestBunApplication } from '../types/application.ts';
import type { BunBodyParserOptionsMap, BunBodyParserType } from '../types/body-parser.ts';
import type { Callback } from '../types/callback.ts';
import type { GatewayHandler, ListenCallback } from '../types/http-server.ts';
import type { InjectOptions } from '../types/inject.ts';
import type { BunListenOptions } from '../types/listen.ts';
import type { NodeListener } from '../types/node-listener.ts';
import type { BunAdapterOptions, PlatformType } from '../types/options.ts';
import type { RequestServer, RequestSettings } from '../types/request.ts';
import type { HeaderValue } from '../types/response.ts';
import type {
  BunServer,
  ErrorHandler,
  NativeRoutes,
  NextFunction,
  RequestHook,
  ResponseHook,
  RouteHandler,
  RouteHandlers,
  VersionedHandler,
} from '../types/route.ts';
import type { FirstHandler, LadderRung, RungParams } from '../types/router.ts';
import type { BunStaticAssetsOptions } from '../types/static-assets.ts';
import type { ViewData, BunViewOptions } from '../types/views.ts';
import { ViewRenderer } from '../views/view-renderer.ts';
import { BunHttpRequest } from './bun-http-request.ts';
import { BunHttpResponse } from './bun-http-response.ts';
import { BunHttpServer } from './bun-http-server.ts';
import { FileReply } from './file-reply.ts';
import { FinalAnswer } from './final-answer.ts';
import { NodeBridge } from './node-bridge.ts';
import { NotFoundScope } from './not-found-scope.ts';
import { PrefixedHandlers } from './prefixed-handlers.ts';
import { RequestHooks } from './request-hooks.ts';
import { StaticAssets } from './static-assets.ts';
import { AdapterSettings } from './utils/adapter-settings.ts';
import { CallbackOnce } from './utils/callback-once.ts';
import { HttpErrors } from './utils/http-errors.ts';
import { HttpHeader } from './utils/http-header.ts';
import { HttpMethod } from './utils/http-method.ts';
import { MediaType } from './utils/media-type.ts';
import { Reply } from './utils/reply.ts';
import { TimeLimits } from './utils/time-limits.ts';
import { TlsServer } from './utils/tls-server.ts';
import { TlsSettings } from './utils/tls-settings.ts';

/**
 * NestJS HTTP adapter on `Bun.serve`.
 *
 * @example
 * const app = await NestFactory.create(AppModule, new BunAdapter());
 * await app.listen(3000);
 *
 * @publicApi
 */
export class BunAdapter extends AbstractHttpAdapter<
  BunHttpServer,
  BunHttpRequest,
  BunHttpResponse,
  NestBunApplication
> {
  // Where a handler registered without a path is mounted, as in Express
  private static readonly rootPath = '/';

  // Nest marks a path without its sub-paths with it: "/api$"
  private static readonly exactPathEnd = '$';

  // What all() registers: whatever Bun passes on, as NodeAdapter takes any method
  private static readonly everyMethod: readonly string[] = METHODS;

  // The fetch fallback has no rung, so nothing shows its raw segments
  private static readonly noParams: RungParams = {};

  // Read before a tool can replace one
  private static readonly methods = new AdapterMethods(BunAdapter.prototype);

  // What Swagger at the root adds next to its page: "//index.html", or "/api//LICENSE". Any other route
  // with an empty segment is refused, as it could be meant to protect something
  private static readonly rootSwagger = /\/\/(?:index\.html|LICENSE)$/;

  private readonly logger = new Logger(BunAdapter.name);
  private readonly settings: RequestSettings;
  private readonly router: RequestRouter;

  // In the order of the middleware, which may stand between them
  private readonly bodyParsers: BodyParsers[] = [];
  private readonly views = new ViewRenderer();
  private readonly fastifyDecorators = new FastifyDecorators();
  private readonly platformType: PlatformType;
  private readonly maxPathSegments: number;
  private readonly shutdownTimeout: number;
  private readonly hasFastRoutes: boolean;
  private refusesOnClosing = false;
  private shownServer: BunHttpServer | null = null;
  private hooks: RequestHooks | null = null;
  private securityHook: SecurityRequestHook<BunHttpRequest> | null = null;
  private readonly notFoundHandlers = new PrefixedHandlers<RouteHandler>();
  private readonly errorHandlers = new PrefixedHandlers<ErrorHandler>();

  public constructor(options: BunAdapterOptions = {}) {
    super();

    const { parseQuery, limits, proxies, ...own } = new AdapterSettings(options);

    // Integrations call use() and get() of what getInstance() returns, or mount it as it is
    const listener = this.createListener();

    this.setInstance(Object.assign(listener, AdapterMethods.bind(this), { handle: listener }));

    // Chosen once, so the request path never branches on options
    this.settings = {
      parseQuery,
      limits,
      proxies,
      getServer: (): BunHttpServer => this.getHttpServer(),
      reportError: (error, request): void => {
        void this.handleError(this.mapDirectory(error, request), request, request.res);
      },
    };

    this.router = new RequestRouter(
      {
        answerNotFound: (request, response): Promise<void> =>
          this.handleNotFound(request, response),
        checkSecurity: (request, response): void => {
          this.runSecurityHook(request, response);
        },
        handleError: (error, request, response): Promise<void> =>
          this.handleError(error, request, response),
        logError: (error): void => {
          this.logger.error(FinalAnswer.describe(error));
        },
      },
      own.maxParamLength,
    );

    this.platformType = own.platformType;
    this.maxPathSegments = own.maxPathSegments;
    this.shutdownTimeout = own.shutdownTimeout;
    this.hasFastRoutes = own.fastRoutes;
  }

  /** Nest waits for it before it registers the routes. */
  public override async init(): Promise<void> {
    // What was added before comes before the controllers, or a check among it could be passed by
    this.router.seal();

    if (this.hasFastRoutes) await RouteFactory.serve(this, BunAdapter.methods);
  }

  public override initHttpServer(options: NestApplicationOptions): void {
    const { httpsOptions, return503OnClosing } = options;

    this.refusesOnClosing = return503OnClosing === true;

    // Now, as wrong options have to stop the start
    const tls = httpsOptions ? TlsSettings.read(httpsOptions) : null;

    this.httpServer = new BunHttpServer({
      readTls: (): Bun.TLSOptions | null => tls,
      limits: this.settings.limits,
      shutdownTimeout: options.forceCloseConnections === true ? 0 : this.shutdownTimeout,
      readMaxBodySize: (): number =>
        Math.max(0, ...this.bodyParsers.map(({ highestLimit }) => highestLimit)),
      buildRoutes: (): NativeRoutes => this.buildRoutes(),
      fetch: (request, server): Promise<Response | undefined> =>
        this.handleTable(request, server, null, BunAdapter.noParams),
    });

    this.shownServer = httpsOptions ? TlsServer.present(this.httpServer) : null;
  }

  public override get(pathOrHandler: string | RouteHandler, ...handlers: RouteHandlers): void {
    this.register(['GET'], pathOrHandler, handlers);
  }

  public override post(pathOrHandler: string | RouteHandler, ...handlers: RouteHandlers): void {
    this.register(['POST'], pathOrHandler, handlers);
  }

  public override put(pathOrHandler: string | RouteHandler, ...handlers: RouteHandlers): void {
    this.register(['PUT'], pathOrHandler, handlers);
  }

  public override delete(pathOrHandler: string | RouteHandler, ...handlers: RouteHandlers): void {
    this.register(['DELETE'], pathOrHandler, handlers);
  }

  public override patch(pathOrHandler: string | RouteHandler, ...handlers: RouteHandlers): void {
    this.register(['PATCH'], pathOrHandler, handlers);
  }

  public override head(pathOrHandler: string | RouteHandler, ...handlers: RouteHandlers): void {
    this.register(['HEAD'], pathOrHandler, handlers);
  }

  public override options(pathOrHandler: string | RouteHandler, ...handlers: RouteHandlers): void {
    this.register(['OPTIONS'], pathOrHandler, handlers);
  }

  public override all(pathOrHandler: string | RouteHandler, ...handlers: RouteHandlers): void {
    this.register(BunAdapter.everyMethod, pathOrHandler, handlers);
  }

  public override search(pathOrHandler: string | RouteHandler, ...handlers: RouteHandlers): void {
    this.register(['SEARCH'], pathOrHandler, handlers);
  }

  public override query(pathOrHandler: string | RouteHandler, ...handlers: RouteHandlers): void {
    this.register(['QUERY'], pathOrHandler, handlers);
  }

  public override propfind(
    pathOrHandler: string | RouteHandler,
    ...handlers: RouteHandler[]
  ): void {
    this.register(['PROPFIND'], pathOrHandler, handlers);
  }

  public override proppatch(
    pathOrHandler: string | RouteHandler,
    ...handlers: RouteHandler[]
  ): void {
    this.register(['PROPPATCH'], pathOrHandler, handlers);
  }

  public override mkcol(pathOrHandler: string | RouteHandler, ...handlers: RouteHandlers): void {
    this.register(['MKCOL'], pathOrHandler, handlers);
  }

  public override copy(pathOrHandler: string | RouteHandler, ...handlers: RouteHandlers): void {
    this.register(['COPY'], pathOrHandler, handlers);
  }

  public override move(pathOrHandler: string | RouteHandler, ...handlers: RouteHandlers): void {
    this.register(['MOVE'], pathOrHandler, handlers);
  }

  public override lock(pathOrHandler: string | RouteHandler, ...handlers: RouteHandlers): void {
    this.register(['LOCK'], pathOrHandler, handlers);
  }

  public override unlock(pathOrHandler: string | RouteHandler, ...handlers: RouteHandlers): void {
    this.register(['UNLOCK'], pathOrHandler, handlers);
  }

  public override listen(
    target: string | number | BunListenOptions | undefined,
    ...options: readonly (string | number | ListenCallback | undefined)[]
  ): void {
    this.httpServer.listen(target, ...options);
  }

  /** The server itself stays in use here: a request pays for no proxy. */
  public override getHttpServer(): BunHttpServer {
    return this.shownServer ?? this.httpServer;
  }

  /** Nest calls it before the shutdown hooks run, which may take a while. */
  public override beforeClose(): void {
    // Or a request that reuses a connection would not get its 503
    this.httpServer.announceClose(!this.refusesOnClosing);

    if (this.refusesOnClosing) this.httpServer.refuseRequests();
  }

  public override close(): Promise<void> {
    return new Promise((resolve) => {
      this.httpServer.close(() => {
        resolve();
      });
    });
  }

  public override getType(): string {
    return this.platformType;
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
      maxParamLength: this.router.maxParamLength,
    };
  }

  public override setErrorHandler(handler: ErrorHandler, prefix?: string): void {
    this.errorHandlers.add(handler, NotFoundScope.create(prefix, []));
  }

  public override setNotFoundHandler(
    handler: RouteHandler,
    prefix?: string,
    excludedRoutes: readonly RouteInfo[] = [],
  ): void {
    const excludedPaths = excludedRoutes.map(({ path }) => this.normalizePath(path));

    this.notFoundHandlers.add(handler, NotFoundScope.create(prefix, excludedPaths));
    this.router.seal();

    // Nest calls it once all routes are there
    this.fastifyDecorators.warn(this.logger);
  }

  public override registerParserMiddleware(_prefix?: string, rawBody = false): void {
    if (!this.hasBodyParser('json')) this.useBodyParser('json', rawBody);
    if (!this.hasBodyParser('urlencoded')) this.useBodyParser('urlencoded', rawBody);
  }

  private hasBodyParser(type: BunBodyParserType): boolean {
    return this.bodyParsers.some((parsers) => parsers.has(type));
  }

  /** What `app.useBodyParser(type, options)` calls. */
  public useBodyParser<Type extends BunBodyParserType>(
    type: Type,
    rawBody: boolean,
    options: BunBodyParserOptionsMap[Type] = {},
  ): this {
    this.openBodyParsers().add(type, options, rawBody);

    return this;
  }

  // Those that follow each other are one step, which is faster
  private openBodyParsers(): BodyParsers {
    const last = this.bodyParsers.at(-1);

    if (last !== undefined && this.router.takesMoreParsers) return last;

    const parsers = new BodyParsers();

    this.bodyParsers.push(parsers);
    this.router.addBodyReader((request) => parsers.read(request));

    return parsers;
  }

  public override mapException(error: unknown): unknown {
    const isBadRequest =
      error instanceof MalformedPathError ||
      HttpErrors.isMalformedInput(error) ||
      (RequestBodyError.isOne(error) && error.statusCode === HttpStatus.BAD_REQUEST);

    if (isBadRequest) return new BadRequestException(error.message, { cause: error });

    if (RequestBodyError.isOne(error)) {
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
    // Not originalUrl, which middleware may write: exclude() goes by it
    return request.requestedUrl;
  }

  public override status(response: BunHttpResponse, statusCode: number): BunHttpResponse {
    response.statusCode = statusCode;

    return response;
  }

  /**
   * Gives a promise only for a `send()` or `json()` that middleware has made async: it may fail.
   * One of `send()` is lost for an object, which goes through `json()` first, as on Node.
   */
  public override reply(response: BunHttpResponse, body: unknown, statusCode?: number): unknown {
    const outcome = this.answerWith(response, body, statusCode);

    // First, as nearly every answer gives itself
    return outcome !== response && Reply.isThenable(outcome) ? outcome : undefined;
  }

  private answerWith(response: BunHttpResponse, body: unknown, statusCode?: number): unknown {
    if (statusCode !== undefined) response.statusCode = statusCode;

    if (body instanceof StreamableFile) {
      new FileReply(body, response).send();

      return undefined;
    }

    if (body === null || body === undefined) return response.replyEmpty();
    if (Reply.isBinary(body)) return response.send(body);
    if (Reply.isScalar(body)) return response.send(String(body));

    return BunAdapter.replyObject(response, body, statusCode);
  }

  private static replyObject(response: BunHttpResponse, value: object, statusCode = 0): unknown {
    const isFailed = response.statusCode >= HttpErrors.lowest;
    const isError = isFailed && value instanceof Error;
    const body = isError ? Reply.describeStatus(response.statusCode) : value;
    const contentType = response.getHeader(HttpHeader.contentType);

    // The handler may have set text/html before it failed, and errors often quote the request
    if (
      typeof contentType === 'string' &&
      !MediaType.isJson(contentType) &&
      Math.max(statusCode, Reply.readStatus(body)) >= HttpErrors.lowest
    ) {
      response.removeHeader(HttpHeader.contentType);
    }

    return response.json(body);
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

  public override setHeader(
    response: BunHttpResponse,
    name: string,
    value: HeaderValue,
  ): BunHttpResponse {
    return response.set(name, value);
  }

  public override appendHeader(
    response: BunHttpResponse,
    name: string,
    value: HeaderValue,
  ): BunHttpResponse {
    return response.appendHeader(name, value);
  }

  /**
   * Runs functions before the routes, also when none matches; below one path or a list of them. An
   * empty list names no path, so nothing runs.
   */
  public override use(...args: readonly unknown[]): void {
    const [first, ...handlers] = args;
    const paths = [first].flat(Infinity);

    // As on NodeAdapter: running for all paths could let in who has no right to
    const isEmptyList = Array.isArray(first) && first.length === 0;

    if (isEmptyList) {
      this.router.use(handlers.flat(), new PathMatcher([], true));
    } else if (paths.every((path) => typeof path === 'string')) {
      // All paths on NodeAdapter and none on Express, so nobody can mean it
      if (Array.isArray(first) && BunAdapter.hasEmptyList(first)) {
        throw new UnsupportedFeatureError('app.use() with an empty list among its paths');
      }

      const isRoot = first === '' || first === BunAdapter.rootPath;

      this.router.use(handlers.flat(), isRoot ? null : new PathMatcher(paths, true));
    } else {
      this.router.use(args.flat());
    }
  }

  private static hasEmptyList(value: unknown): boolean {
    if (!Array.isArray(value)) return value === undefined;

    // Not some() alone, which leaves out holes
    return value.length === 0 || Array.from(value).some((one) => BunAdapter.hasEmptyList(one));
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

      this.router.use([handler], matcher);
    };
  }

  /** Runs before everything else, also for a request no route takes; several run in their order. */
  public override registerSecurityHook(hook: SecurityRequestHook<BunHttpRequest>): void {
    const { securityHook: earlier } = this;

    // Nest registers one of its own, which must not take the place of that of the application
    this.securityHook =
      earlier === null
        ? hook
        : (request, response): Error | undefined => {
            const rejection = earlier(request, response);

            // Not for undefined alone: false lets a request in too, and must not skip the next one
            if (rejection) return rejection;

            return hook(request, response);
          };
  }

  /** Runs before everything else; the request goes on once it calls its last argument. */
  public override setOnRequestHook(hook: RequestHook): void {
    this.openHooks().onRequest = hook;
  }

  /** Runs once an answer is complete. */
  public override setOnResponseHook(hook: ResponseHook): void {
    this.openHooks().onResponse = hook;
  }

  private openHooks(): RequestHooks {
    this.hooks ??= new RequestHooks(this);

    return this.hooks;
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
      const answer: Callback<CorsOptions> = (error, chosen) => {
        if (error) next(error);
        else new CorsPolicy(chosen).apply(request, response, next);
      };

      CallbackOnce.run(options, request, answer);
    });
  }

  /** Serves the files of a folder, or one file: `app.useStaticAssets('public', { prefix: '/assets' })`. */
  public override useStaticAssets(folder: string, options: BunStaticAssetsOptions = {}): this {
    const assets = new StaticAssets(folder, options);

    this.use(options.prefix ?? BunAdapter.rootPath, assets.handle.bind(assets));

    return this;
  }

  /** Chooses the engine of `@Render()`: `'ejs'`, or `{ engine: { ejs }, root: 'views' }`. */
  public override setViewEngine(engine: string | BunViewOptions): this {
    this.views.setEngine(engine);

    return this;
  }

  /** The folder of the views, or several. */
  public setBaseViewsDir(folders: string | readonly string[]): this {
    this.views.setFolders(folders);

    return this;
  }

  /** A value every view gets, unless `response.locals` or the handler give another. */
  public setLocal(name: string, value: unknown): this {
    this.views.setLocal(name, value);

    return this;
  }

  public override async render(
    response: BunHttpResponse,
    view: string,
    data?: ViewData,
  ): Promise<void> {
    const html = await this.views.render(view, { ...response.locals, ...data });

    if (!response.hasHeader(HttpHeader.contentType)) {
      response.setHeader(HttpHeader.contentType, MediaType.html);
    }

    const sending: unknown = response.send(html);

    // Of middleware that has made it async, and may fail
    if (sending !== response) await sending;
  }

  public override applyVersionFilter(
    handler: RouteHandler,
    version: VersionValue,
    versioningOptions: VersioningOptions,
  ): VersionedHandler {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Nest names no better type
    return VersionFilter.wrap(handler, version, versioningOptions) as VersionedHandler;
  }

  // With several handlers each is a route of its own, which next() of the one before reaches
  private register(
    methods: readonly string[],
    pathOrHandler: string | RouteHandler,
    handlers: RouteHandlers,
  ): void {
    if (typeof pathOrHandler === 'string') {
      for (const handler of handlers.flat()) this.addRoute(methods, pathOrHandler, handler);
    } else if (typeof pathOrHandler !== 'function') {
      // Express takes a RegExp or a list; here it would answer "/" with an error
      throw new UnsupportedFeatureError(`Route path "${String(pathOrHandler)}"`);
    } else {
      this.register(methods, BunAdapter.rootPath, [pathOrHandler, ...handlers]);
    }
  }

  private addRoute(methods: readonly string[], path: string, handler: RouteHandler): void {
    const wildcard = RoutePath.findBareWildcard(path);

    // Past six groups NodeAdapter falls back to path-to-regexp, not ported yet
    if (!RoutePath.canExpand(path)) throw new UnsupportedFeatureError(`Route path "${path}"`);

    // Such a route matches "/" too, where its wildcard is empty
    const variants = RoutePath.expand(wildcard === null ? path : `{${path}}`);

    if (methods.join() === HttpMethod.get && BunAdapter.rootSwagger.test(path)) {
      this.logger.debug(`Left out the route "${path}", which has an empty segment.`);

      return;
    }

    // Refused here rather than answered 404 on every request
    if (!variants.some((variant) => RoutePath.isReachable(variant, this.maxPathSegments))) {
      throw new UnsupportedFeatureError(
        `Route path "${path}" with an empty segment or more than maxPathSegments (${this.maxPathSegments})`,
      );
    }

    const names = methods.map((method) => [method.toLowerCase(), true]);

    // Frozen, as all requests of the route get the same one
    const description = Object.freeze({ path, methods: Object.freeze(Object.fromEntries(names)) });

    this.router.addRoute(
      methods,
      variants,
      wildcard === null ? handler : BunAdapter.keepFirstSlash(wildcard, handler),
      description,
    );

    this.fastifyDecorators.inspect(handler);
  }

  // Without a slash before it, a wildcard takes the first one too, as an empty segment
  private static keepFirstSlash(name: string, handler: RouteHandler): RouteHandler {
    return (request, response, next) => {
      request.params[name] = ['', ...[request.params[name] ?? ''].flat()];

      return handler(request, response, next);
    };
  }

  // Every request reaches the table; Bun.serve matches the rungs only for raw segments
  private buildRoutes(): NativeRoutes {
    const routes: NativeRoutes = {};

    for (const rung of RouteLadder.listRungs(this.maxPathSegments)) {
      routes[rung.path] = (request, server): Promise<Response | undefined> =>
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
  ): Promise<Response | undefined> {
    const target = RequestTarget.parse(webRequest.url);
    const { gateways } = this.httpServer;

    if (gateways?.serves(target.path, webRequest)) {
      return this.handOver(gateways, webRequest, server, target);
    }

    const first = this.router.lookUp(webRequest, target, rung, params);

    return this.handleRequest(first, webRequest, server, target.text);
  }

  /**
   * Answers a request without a server, for tests; the application only has to be initialized.
   *
   * @example
   * const response = await app.inject({ method: 'POST', url: '/cats', payload: { name: 'Tom' } });
   */
  public inject(options: string | InjectOptions = {}): InjectChain {
    return new InjectChain(options, (webRequest, server) =>
      this.receive(webRequest, server, RequestTarget.parse(webRequest.url).path),
    );
  }

  // For a server of node:http
  private createListener(): NodeListener {
    return NodeBridge.createListener((...args) => this.receive(...args));
  }

  private async receive(
    webRequest: Request,
    server: RequestServer,
    path: string,
    prepare?: (request: BunHttpRequest) => void,
  ): Promise<Response> {
    if (this.httpServer.isRefusing) return BunHttpServer.buildUnavailable();

    return this.dispatch(webRequest, server, path, prepare);
  }

  // Without Bun.serve; the path as sent shows what the URL of a Request has lost
  private dispatch(
    webRequest: Request,
    server: RequestServer,
    path: string,
    prepare?: (request: BunHttpRequest) => void,
  ): Promise<Response> {
    const target = RequestTarget.parse(webRequest.url);
    const { rung, params } = RouteLadder.matchPath(path, this.maxPathSegments);
    const first = this.router.lookUp(webRequest, target, rung, params);

    const request = new BunHttpRequest(
      webRequest,
      first.params,
      server,
      this.settings,
      target.text,
    );

    prepare?.(request);

    return this.start(first, request, server);
  }

  // As on Node, neither middleware nor routes see such a request
  private async handOver(
    handler: GatewayHandler,
    webRequest: Request,
    server: BunServer,
    { text, path }: RequestTarget,
  ): Promise<Response | undefined> {
    const request = new BunHttpRequest(webRequest, {}, server, this.settings, text);

    // A gateway may ask for it at any time, but Bun forgets it with the upgrade
    request.rememberClient();
    request.upgrade = webRequest.headers.has(HttpHeader.upgrade);
    request.res.isForGateway = true;
    this.limitTime(request, server);

    const { idle, download } = this.settings.limits;
    let limit = idle;

    try {
      const response = await this.answerGateway(request, () =>
        handler.handle(request, webRequest, server, path),
      );

      const length = Number(response?.headers.get(HttpHeader.contentLength) ?? 0);

      if (TimeLimits.isLargeSize(length)) {
        limit = download;
        request.noteLargeWhole();
      }

      return response;
    } finally {
      // Or a client it refused could keep the connection for good
      server.timeout(webRequest, limit);
    }
  }

  // On Node a tool hears of a poll as of any request, but not of a handshake of WebSocket
  private answerGateway(
    request: BunHttpRequest,
    answer: () => Promise<Response | undefined>,
  ): Promise<Response | undefined> {
    if (!this.httpServer.isFollowed || request.upgrade) return answer();

    return new Promise((resolve) => {
      this.httpServer.follow(request, () => {
        resolve(BunAdapter.tellEnd(request.res, answer()));
      });
    });
  }

  // The answer goes past our response, whose end the tool waits for
  private static async tellEnd(
    shown: BunHttpResponse,
    answer: Promise<Response | undefined>,
  ): Promise<Response | undefined> {
    const response = await answer;

    if (response !== undefined) shown.statusCode = response.status;

    setImmediate(() => {
      shown.emit('finish');
      shown.emit('close');
    });

    return response;
  }

  private handleRequest(
    first: FirstHandler,
    webRequest: Request,
    server: RequestServer,
    target: string,
  ): Promise<Response> {
    return this.start(
      first,
      new BunHttpRequest(webRequest, first.params, server, this.settings, target),
      server,
    );
  }

  // The answer goes out once it is sent, even when the handler still has work to do
  private start(
    first: FirstHandler,
    request: BunHttpRequest,
    server: RequestServer,
  ): Promise<Response> {
    const result = request.res.takeResult();

    // Before the hooks, which take their time too and may answer by themselves
    this.limitTime(request, server);

    if (this.httpServer.isFollowed) {
      this.httpServer.follow(request, () => {
        this.run(first, request, true);
      });
    } else this.run(first, request, this.httpServer.announce(request));

    return result;
  }

  private run(first: FirstHandler, request: BunHttpRequest, isWatched: boolean): void {
    // The URL that a listener has left is routed by, so checks have to go by it too. Once, behind the
    // hook if there is one; and not for Express, which has replaced the prototype
    if (isWatched && this.hooks?.onRequest == null && request instanceof BunHttpRequest) {
      request.keepUrl();
    }

    if (this.hooks === null) {
      this.router.run(first, request);
    } else {
      request.show();

      this.hooks.start(request, request.res, (error) => {
        if (error) this.router.fail(first, request, error);
        else this.router.run(first, request);
      });
    }
  }

  // Bun lifts the limit itself once a body is in, over TLS not always; before that a silent client
  // must not stay
  private limitTime(request: BunHttpRequest, server: RequestServer): void {
    const { webRequest } = request;

    request.expectsBody = BodyReader.isExpected(webRequest);
    server.timeout(webRequest, request.expectsBody ? this.settings.limits.body : TimeLimits.none);
  }

  private runSecurityHook(request: BunHttpRequest, response: BunHttpResponse): void {
    if (this.securityHook === null) return;

    request.show();

    const rejection = this.securityHook(request, response);

    // Any falsy value lets it in, as on Node
    if (rejection) throw rejection;
  }

  private async handleNotFound(request: BunHttpRequest, response: BunHttpResponse): Promise<void> {
    if (this.notFoundHandlers.isEmpty) {
      response.statusCode = HttpStatus.NOT_FOUND;
      response.end();

      return;
    }

    // Middleware answers it, and still called next()
    if (response.headersSent) {
      response.expectEnd();

      return;
    }

    const handler = this.notFoundHandlers.find(RequestTarget.cutQuery(request.url));

    if (handler === null) {
      FinalAnswer.sendNotFound(request);

      return;
    }

    await handler(request, response, (error?: unknown) => {
      const isOpen = NextSignal.isError(error) && !response.headersSent;

      if (isOpen) void this.handleError(error, request, response);
      else FinalAnswer.send(request);
    });
  }

  // As in Express, a directory answers like a path no route takes
  private mapDirectory(error: unknown, request: BunHttpRequest): unknown {
    return SendFileError.isDirectory(error)
      ? new NotFoundException(`Cannot ${request.method} ${this.getRequestUrl(request)}`)
      : error;
  }

  private async handleError(
    error: unknown,
    request: BunHttpRequest,
    response: BunHttpResponse,
  ): Promise<void> {
    // Express swapped its prototype, so a filter could only fail and hide the error
    if (!(response instanceof BunHttpResponse)) {
      this.failRequest(error, request, response);

      return;
    }

    // Inside too: nobody catches what fails here, which would end the process
    try {
      if (request instanceof BunHttpRequest) request.leaveHook();

      const handler = this.errorHandlers.findAny(BunAdapter.readSentPath(request));

      if (handler === null) {
        FinalAnswer.send(request, error);

        return;
      }

      // As on NodeAdapter, no filter makes a path of what is refused for its length
      const refusal = error instanceof ParamTooLongError ? error : undefined;

      await handler(error, request, response, (passedOn?: unknown) => {
        FinalAnswer.send(request, NextSignal.isError(passedOn) ? passedOn : refusal);
      });
    } catch (failure) {
      this.failRequest(failure, request, response);
    }
  }

  // Empty where no prefix can be told: the path cannot be decoded, or Express replaced the prototype
  private static readSentPath(request: BunHttpRequest): string {
    if (!(request instanceof BunHttpRequest)) return '';

    const path = RequestTarget.cutQuery(request.servedUrl);

    return RequestTarget.isDecodable(path) ? path : '';
  }

  private static explain(reason: unknown): unknown {
    if (reason) return reason;

    return new FailedCallbackError();
  }

  // Without this, a failing filter would leave the request unanswered and the log empty
  private failRequest(reason: unknown, request: BunHttpRequest, response: BunHttpResponse): void {
    // A filter may throw nothing, which is no next() either
    const failure = BunAdapter.explain(reason);

    try {
      const isOpen = response instanceof BunHttpResponse && !response.headersSent;

      if (isOpen) {
        FinalAnswer.send(request, failure);

        return;
      }
    } catch {
      // A response that is broken itself: answered below
    }

    this.logger.error(FinalAnswer.describe(failure));
    BunHttpResponse.abandon(response);
  }
}
