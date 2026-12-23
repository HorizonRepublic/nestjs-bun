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
import { InvalidAdapterOptionError } from '../errors/invalid-adapter-option.error.ts';
import { MalformedPathError } from '../errors/malformed-path.error.ts';
import { RequestBodyError } from '../errors/request-body.error.ts';
import { SendFileError } from '../errors/send-file.error.ts';
import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import { InjectChain } from '../inject/inject-chain.ts';
import { CorsPolicy } from '../middleware/cors-policy.ts';
import { PathMatcher } from '../router/path-matcher.ts';
import { RequestRouter } from '../router/request-router.ts';
import { RequestTarget } from '../router/request-target.ts';
import { RouteLadder } from '../router/route-ladder.ts';
import { RoutePath } from '../router/route-path.ts';
import { RouteTable } from '../router/route-table.ts';
import { VersionFilter } from '../router/version-filter.ts';
import type {
  BunBodyParserOptionsMap,
  BunBodyParserType,
  FormParser,
} from '../types/body-parser.ts';
import type { Callback } from '../types/callback.ts';
import type { GatewayHandler, ListenCallback } from '../types/http-server.ts';
import type { InjectOptions } from '../types/inject.ts';
import type { BunListenOptions } from '../types/listen.ts';
import type { BunAdapterOptions, PlatformType, QueryParser } from '../types/options.ts';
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
import type { StaticAssetsOptions } from '../types/static-assets.ts';
import type { ViewData, ViewOptions } from '../types/views.ts';
import { ViewRenderer } from '../views/view-renderer.ts';
import { BunHttpRequest } from './bun-http-request.ts';
import { BunHttpResponse } from './bun-http-response.ts';
import { BunHttpServer } from './bun-http-server.ts';
import { FileReply } from './file-reply.ts';
import { NotFoundScope } from './not-found-scope.ts';
import { ProxyTrust } from './proxy-trust.ts';
import { RequestHooks } from './request-hooks.ts';
import { StaticAssets } from './static-assets.ts';
import { CallbackOnce } from './utils/callback-once.ts';
import { HttpErrors } from './utils/http-errors.ts';
import { HttpHeader } from './utils/http-header.ts';
import { MediaType } from './utils/media-type.ts';
import { QueryString } from './utils/query.ts';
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
 */
export class BunAdapter extends AbstractHttpAdapter<
  BunHttpServer,
  BunHttpRequest,
  BunHttpResponse
> {
  // What integrations read through getType() to branch on the platform
  private static readonly platformTypes: readonly PlatformType[] = ['bun', 'node', 'express'];

  private static readonly lowestErrorStatus: number = HttpStatus.BAD_REQUEST;

  private static readonly knownOptions: Readonly<Record<keyof BunAdapterOptions, true>> = {
    querystringParser: true,
    maxParamLength: true,
    maxPathSegments: true,
    shutdownTimeout: true,
    idleTimeout: true,
    bodyTimeout: true,
    trustProxy: true,
    platformType: true,
  };

  // Where a handler registered without a path is mounted, as in Express
  private static readonly rootPath = '/';

  // Nest marks a path without its sub-paths with it: "/api$"
  private static readonly exactPathEnd = '$';

  // What all() registers: whatever Bun passes on, as NodeAdapter takes any method
  private static readonly everyMethod: readonly string[] = METHODS;

  // The fetch fallback has no rung, so nothing shows its raw segments
  private static readonly noParams: RungParams = {};

  private readonly logger = new Logger(BunAdapter.name);
  private readonly settings: RequestSettings;
  private readonly router: RequestRouter;
  private readonly bodyParsers = new BodyParsers();
  private readonly views = new ViewRenderer();
  private readonly platformType: PlatformType;
  private readonly maxPathSegments: number;
  private readonly shutdownTimeout: number;
  private refusesOnClosing = false;
  private shownServer: BunHttpServer | null = null;
  private hooks: RequestHooks | null = null;
  private securityHook: SecurityRequestHook<BunHttpRequest> | null = null;
  private notFoundHandler: RouteHandler | null = null;
  private notFoundScope: NotFoundScope | null = null;
  private errorHandler: ErrorHandler | null = null;

  public constructor(options: BunAdapterOptions = {}) {
    super();
    BunAdapter.assertKnownOptions(options);

    // Integrations call use() and get() of what getInstance() returns
    this.setInstance(this);

    // Chosen once, so the request path never branches on options
    this.settings = {
      parseQuery: BunAdapter.readQueryParser(options.querystringParser),
      limits: new TimeLimits(options),
      proxies: ProxyTrust.fromOption(options.trustProxy),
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
        readBody: (request): Promise<unknown> | null => this.bodyParsers.read(request),
        handleError: (error, request, response): Promise<void> =>
          this.handleError(error, request, response),
        failRequest: (failure, response): void => {
          this.failRequest(failure, response);
        },
      },
      BunAdapter.readMaxParamLength(options.maxParamLength),
    );

    this.platformType = BunAdapter.readPlatformType(options.platformType);
    this.maxPathSegments = BunAdapter.readMaxPathSegments(options.maxPathSegments);
    this.shutdownTimeout = BunAdapter.readShutdownTimeout(options.shutdownTimeout);
  }

  // Without types, or from NodeAdapter: a limit that does nothing would be a security hole
  private static assertKnownOptions(options: BunAdapterOptions): void {
    for (const [name, value] of Object.entries(options)) {
      if (value === undefined || Object.hasOwn(BunAdapter.knownOptions, name)) continue;

      throw new UnsupportedFeatureError(`The option "${name}"`);
    }
  }

  public override initHttpServer(options: NestApplicationOptions): void {
    const { httpsOptions, return503OnClosing } = options;

    this.refusesOnClosing = return503OnClosing === true;

    this.httpServer = new BunHttpServer({
      tls: httpsOptions ? TlsSettings.read(httpsOptions) : null,
      limits: this.settings.limits,
      shutdownTimeout: options.forceCloseConnections === true ? 0 : this.shutdownTimeout,
      readMaxBodySize: (): number => this.bodyParsers.highestLimit,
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
      maxParamLength: this.router.table.maxParamLength,
    };
  }

  public override setErrorHandler(handler: ErrorHandler): void {
    this.errorHandler = handler;
  }

  public override setNotFoundHandler(
    handler: RouteHandler,
    prefix?: string,
    excludedRoutes: readonly RouteInfo[] = [],
  ): void {
    this.notFoundHandler = handler;

    this.notFoundScope = NotFoundScope.create(
      prefix,
      excludedRoutes.map(({ path }) => this.normalizePath(path)),
    );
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
    this.router.middleware.addBodyReader();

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
    // Not originalUrl, which middleware may write: exclude() goes by it
    return request.target;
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
      response.replyEmpty();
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

      this.router.middleware.add(handlers.flat(), isRoot ? null : new PathMatcher(paths, true));
    } else {
      this.router.middleware.add(args.flat());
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

      this.router.middleware.add([handler], matcher);
    };
  }

  /** Runs before everything else, also for a request no route takes. */
  public override registerSecurityHook(hook: SecurityRequestHook<BunHttpRequest>): void {
    this.securityHook = hook;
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
    this.hooks ??= new RequestHooks();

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

  /** Serves the files of a folder: `app.useStaticAssets('public', { prefix: '/assets' })`. */
  public override useStaticAssets(folder: string, options: StaticAssetsOptions = {}): this {
    const assets = new StaticAssets(folder, options);

    this.use(options.prefix ?? BunAdapter.rootPath, assets.handle.bind(assets));

    return this;
  }

  /** Chooses the engine of `@Render()`: `'ejs'`, or `{ engine: { ejs }, root: 'views' }`. */
  public override setViewEngine(engine: string | ViewOptions): this {
    this.views.setEngine(engine);

    return this;
  }

  /** The folder of the views, or several. */
  public setBaseViewsDir(folders: string | readonly string[]): this {
    this.views.setFolders(folders);

    return this;
  }

  /** A value every view gets, unless `response.locals` or the handler give another. */
  public setLocal(name: string, value: unknown): void {
    this.views.setLocal(name, value);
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

    response.send(html);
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

    // Refused here rather than answered 404 on every request
    if (!variants.some((variant) => RoutePath.isReachable(variant, this.maxPathSegments))) {
      throw new UnsupportedFeatureError(
        `Route path "${path}" with an empty segment or more than maxPathSegments (${this.maxPathSegments})`,
      );
    }

    const names = methods.map((method) => [method.toLowerCase(), true]);

    // Frozen, as all requests of the route get the same one
    const description = Object.freeze({ path, methods: Object.freeze(Object.fromEntries(names)) });

    this.router.table.add(
      methods,
      variants,
      wildcard === null ? handler : BunAdapter.keepFirstSlash(wildcard, handler),
      description,
    );
  }

  // Without a slash before it, a wildcard takes the first one too, as an empty segment
  private static keepFirstSlash(name: string, handler: RouteHandler): RouteHandler {
    return (request, response, next) => {
      request.params[name] = ['', ...[request.params[name] ?? ''].flat()];

      return handler(request, response, next);
    };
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

  private static readPlatformType(type: PlatformType = 'bun'): PlatformType {
    if (!BunAdapter.platformTypes.includes(type)) {
      throw new InvalidAdapterOptionError('platformType', type, '"bun", "node" or "express"');
    }

    return type;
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
    return new InjectChain(options, (webRequest, server) => {
      const target = RequestTarget.parse(webRequest.url);
      const { rung, params } = RouteLadder.matchPath(target.path, this.maxPathSegments);
      const first = this.router.lookUp(webRequest, target, rung, params);

      return this.handleRequest(first, webRequest, server, target.text);
    });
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
    this.limitTime(webRequest, server);

    try {
      return await handler.handle(request, webRequest, server, path);
    } finally {
      // Or a client it refused could keep the connection for good
      server.timeout(webRequest, this.settings.limits.idle);
    }
  }

  // The answer goes out once it is sent, even when the handler still has work to do
  private handleRequest(
    first: FirstHandler,
    webRequest: Request,
    server: RequestServer,
    target: string,
  ): Promise<Response> {
    const request = new BunHttpRequest(webRequest, first.params, server, this.settings, target);
    const result = request.res.takeResult();

    // Before the hooks, which take their time too and may answer by themselves
    this.limitTime(webRequest, server);

    this.httpServer.announce(request);

    if (this.hooks === null) {
      this.router.run(first, request, request.res);
    } else {
      this.hooks.start(request, request.res, (error) => {
        if (error) void this.handleError(error, request, request.res);
        else this.router.runChanged(first, request);
      });
    }

    return result;
  }

  // Bun lifts the limit itself once a body is in; before that a silent client must not stay
  private limitTime(request: Request, server: RequestServer): void {
    const { limits } = this.settings;

    server.timeout(request, BodyReader.isExpected(request) ? limits.body : TimeLimits.none);
  }

  private runSecurityHook(request: BunHttpRequest, response: BunHttpResponse): void {
    const rejection = this.securityHook?.(request, response);

    if (rejection !== undefined) throw rejection;
  }

  private async handleNotFound(request: BunHttpRequest, response: BunHttpResponse): Promise<void> {
    if (this.notFoundHandler === null) {
      response.statusCode = HttpStatus.NOT_FOUND;
      response.end();

      return;
    }

    // Middleware answers it, and still called next()
    if (response.headersSent) return;

    if (this.notFoundScope?.covers(BunHttpRequest.cutQuery(request.url)) === false) {
      NotFoundScope.answerOutside(request);

      return;
    }

    await this.notFoundHandler(request, response, () => {
      response.end();
    });
  }

  // As in Express, a directory answers like a path no route takes
  private mapDirectory(error: unknown, request: BunHttpRequest): unknown {
    return error instanceof SendFileError && error.code === 'EISDIR'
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
