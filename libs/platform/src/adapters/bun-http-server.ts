import { AsyncLocalStorage } from 'node:async_hooks';
import { channel } from 'node:diagnostics_channel';
import { EventEmitter } from 'node:events';

import { HttpStatus, Logger } from '@nestjs/common';

import { InvalidAdapterOptionError } from '../errors/invalid-adapter-option.error.ts';
import { MissingGatewayAdapterError } from '../errors/missing-gateway-adapter.error.ts';
import { ServerAlreadyListeningError } from '../errors/server-already-listening.error.ts';
import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import type {
  BunHttpServerAddress,
  BunServeHandlers,
  GatewayHandler,
  ListenCallback,
  GatewayLimits,
} from '../types/http-server.ts';
import type { BunListenOptions, ListenTarget } from '../types/listen.ts';
import type { BunServer } from '../types/route.ts';
import type { BunHttpRequest } from './bun-http-request.ts';
import type { BunHttpResponse } from './bun-http-response.ts';
import type { ClientConnection } from './client-connection.ts';
import { GatewayGroup } from './gateway-group.ts';
import { HttpHeader } from './utils/http-header.ts';
import { IdleConnections } from './utils/idle-connections.ts';
import { ListenAddress } from './utils/listen-address.ts';
import { MediaType } from './utils/media-type.ts';
import { TimeLimits } from './utils/time-limits.ts';
import { Time } from './utils/time.ts';

/**
 * What `app.getHttpServer()` returns: starts and stops `Bun.serve` with the
 * `net.Server` calls that Nest and supertest make.
 *
 * @publicApi
 */
export class BunHttpServer extends EventEmitter {
  // The net.Server events that Nest and supertest listen for
  private static readonly events = {
    error: 'error',
    listening: 'listening',
    close: 'close',
    request: 'request',
    timeout: 'timeout',
  } as const;

  // Bun tells of no connection; who listens only counts them, as Apollo Server does to close
  private static readonly silentEvents: readonly unknown[] = ['connection', 'secureConnection'];

  private static readonly upgrade = 'upgrade';

  // Where a server of Node tells of each request; tools that watch them wrap emit() of that server
  private static readonly requestStart = channel('http.server.request.start');

  // EventEmitter's own, sent before a listener is added
  private static readonly newListener = 'newListener';

  /**
   * Milliseconds: well under the 30 s that Kubernetes gives a container to stop.
   *
   * @internal
   */
  public static readonly defaultShutdownTimeout: number = Time.toMs({ seconds: 10 });

  // Bun's own default; it also bounds a body the handler reads by itself
  private static readonly defaultMaxBodySize = 128 * 2 ** 20;

  // How often close() looks whether the last answers are out
  private static readonly drainCheckMs = 10;

  // A client that waited for its connection sends the next request right after the answer
  private static readonly lastRequestMs = 50;

  // A field, as every request asks for it; stays true after the last listener has left
  private hasWatcher = false;

  /**
   * Whether a tool follows the requests, such as Sentry: each then runs within the "request" event, so
   * that what the tool sets around the event is there for it alone.
   *
   * @internal
   */
  public isFollowed = false;

  private readonly followed = new WeakMap<object, () => void>();
  private answerLimit = 0;
  private headersLimit = 0;

  private refusesRequests = false;

  // Bun calls a handler in the context it was given in: that of listen(), as on Node, and never that
  // of who closes the application
  private runAsStarted: ReturnType<typeof AsyncLocalStorage.snapshot> =
    AsyncLocalStorage.snapshot();

  // By server, as it may listen again before the last one is done
  private readonly contexts = new WeakMap<object, typeof this.runAsStarted>();

  private readonly logger = new Logger(BunHttpServer.name);
  private server: BunServer | null = null;
  private gatewayHandler: GatewayHandler | null = null;
  private stopped: Promise<void> = Promise.resolve();
  private hasSentLarge = false;
  private deadline: number | null = null;
  private takenForGateways: GatewayLimits | null = null;

  /**
   * Its requests are over, also those of a server of node:http in front.
   *
   * @internal
   */
  public hasStopped = false;

  /** @internal */
  public constructor(private readonly handlers: BunServeHandlers) {
    super();

    this.on(BunHttpServer.newListener, (event) => {
      if (event === BunHttpServer.upgrade) this.listenForUpgrades();
      else BunHttpServer.assertEmitted(event);

      this.hasWatcher ||=
        event === BunHttpServer.events.request || event === BunHttpServer.events.timeout;
    });
  }

  // There is no raw socket to give them, so a gateway handler has to know what to do instead
  private listenForUpgrades(): void {
    if (this.gatewayHandler?.listenForUpgrades === undefined) {
      throw new MissingGatewayAdapterError();
    }

    this.gatewayHandler.listenForUpgrades(this);
  }

  // Others would wait forever
  private static assertEmitted(event: string | symbol): void {
    const emitted: readonly unknown[] = Object.values(BunHttpServer.events);

    if (emitted.includes(event) || BunHttpServer.silentEvents.includes(event)) return;

    throw new UnsupportedFeatureError(`The "${String(event)}" event of the HTTP server`);
  }

  /** Milliseconds, by Node's name for the `idleTimeout` option; counts from the next answer. */
  public get keepAliveTimeout(): number {
    return TimeLimits.toMilliseconds(this.handlers.limits.idle);
  }

  public set keepAliveTimeout(milliseconds: number) {
    this.handlers.limits.setIdle(milliseconds);
    this.warnOfHeaders();
  }

  /** Milliseconds, by Node's name for the `bodyTimeout` option. */
  public get requestTimeout(): number {
    return TimeLimits.toMilliseconds(this.handlers.limits.body);
  }

  public set requestTimeout(milliseconds: number) {
    this.handlers.limits.setBody(milliseconds);
  }

  /** Milliseconds. Bun counts headers within `keepAliveTimeout`, so a shorter limit is not kept. */
  public get headersTimeout(): number {
    return this.keepAliveTimeout;
  }

  public set headersTimeout(milliseconds: number) {
    this.headersLimit = milliseconds;
    this.warnOfHeaders();
  }

  private warnOfHeaders(): void {
    const { keepAliveTimeout, headersLimit } = this;

    if (headersLimit > 0 && (keepAliveTimeout === 0 || headersLimit < keepAliveTimeout)) {
      this.logger.warn(
        `Headers may take as long as keepAliveTimeout, ${keepAliveTimeout} ms (0 is no limit): Bun has no headersTimeout.`,
      );
    }
  }

  /** Milliseconds, as `setTimeout()` has set them; 0 for none. */
  public get timeout(): number {
    return this.answerLimit;
  }

  public set timeout(milliseconds: number) {
    this.setTimeout(milliseconds);
  }

  /**
   * What `response.setTimeout()` does, for each request from now on: cuts an answer that long without
   * a new part, or calls back instead. A request may set another limit for itself.
   */
  public setTimeout(milliseconds = 0, callback?: (socket: ClientConnection) => void): this {
    if (!(milliseconds >= 0)) {
      throw new InvalidAdapterOptionError(
        'timeout',
        milliseconds,
        'milliseconds from 0, for no limit',
        'the HTTP server',
      );
    }

    this.answerLimit = milliseconds;
    this.hasWatcher ||= milliseconds > 0;

    if (typeof callback === 'function') this.on(BunHttpServer.events.timeout, callback);

    return this;
  }

  /** Bun counts no connections, so a limit throws: let the proxy or the system hold it. */
  public get maxConnections(): number | undefined {
    return undefined;
  }

  public set maxConnections(count: number | null | undefined) {
    if ((count ?? Infinity) !== Infinity) {
      throw new UnsupportedFeatureError('"maxConnections" of the HTTP server');
    }
  }

  /** As `maxConnections`; 0 is no limit. */
  public get maxRequestsPerSocket(): number {
    return 0;
  }

  public set maxRequestsPerSocket(count: number | null | undefined) {
    if ((count ?? 0) !== 0) {
      throw new UnsupportedFeatureError('"maxRequestsPerSocket" of the HTTP server');
    }
  }

  /** @internal */
  public get gateways(): GatewayHandler | null {
    return this.gatewayHandler;
  }

  /** Runs what waits for the event within it, as whoever has wrapped this method expects. */
  public override emit(event: string | symbol, ...args: unknown[]): boolean {
    const isHeard = super.emit(event, ...args);

    if (event === BunHttpServer.events.request) this.runFollowed(args[0]);

    return isHeard;
  }

  private runFollowed(request: unknown): void {
    const run = typeof request === 'object' && request !== null && this.followed.get(request);

    if (!run) return;

    this.followed.delete(Object(request));
    run();
  }

  /**
   * Starts a request for the tools that follow them; it may be answered by one of them.
   *
   * @internal
   */
  public follow(request: BunHttpRequest, run: () => void): void {
    const { res: response, socket } = request;

    if (!response.isForGateway) this.limitAnswer(response);

    request.show();
    this.followed.set(request, run);
    BunHttpServer.requestStart.publish({ request, response, socket, server: this });
    this.emit(BunHttpServer.events.request, request, response);
  }

  /**
   * Tells the listeners of "request", which only watch: the routes answer. Whether there are any.
   *
   * @internal
   */
  public announce(request: BunHttpRequest): boolean {
    if (!this.hasWatcher) return false;

    this.limitAnswer(request.res);

    request.show();

    this.emit(BunHttpServer.events.request, request, request.res);

    return true;
  }

  private limitAnswer(response: BunHttpResponse): void {
    // A handler may set a limit of its own, which the listeners hear of too
    if (this.answerLimit === 0 && this.listenerCount(BunHttpServer.events.timeout) === 0) return;

    // Now, as Express replaces the prototype of the response
    const { socket } = response;

    response.onSilence = (): boolean => this.emit(BunHttpServer.events.timeout, socket);

    if (this.answerLimit > 0) {
      response.setTimeout(this.answerLimit);
      response.hasCommonLimit = true;
    }
  }

  /**
   * Lets one handler take requests and WebSockets; Bun wants to know before it listens.
   *
   * @internal
   */
  public handleGateways(handler: GatewayHandler): void {
    if (this.server !== null) throw new ServerAlreadyListeningError();

    const known = this.gatewayHandler;

    this.gatewayHandler = known === null ? handler : BunHttpServer.combine(known, handler);
  }

  // Two of a kind would take the clients of each other
  private static combine(known: GatewayHandler, added: GatewayHandler): GatewayHandler {
    const takesUpgrades = [known, added].filter((one) => one.listenForUpgrades !== undefined);

    if (known instanceof GatewayGroup || takesUpgrades.length !== 1) {
      throw new UnsupportedFeatureError('A second gateway handler of a kind');
    }

    return new GatewayGroup([known, added]);
  }

  public get listening(): boolean {
    return this.server !== null;
  }

  public listen(
    target: number | string | BunListenOptions | undefined,
    ...options: readonly (string | number | ListenCallback | undefined)[]
  ): this {
    if (this.server !== null) {
      queueMicrotask(() =>
        this.emit(BunHttpServer.events.error, new ServerAlreadyListeningError()),
      );

      return this;
    }

    // net.Server also takes a backlog between the two, which Bun has no setting for
    const hostname = options.find((option) => typeof option === 'string');
    const onListening = options.find((option) => typeof option === 'function');

    this.runAsStarted = AsyncLocalStorage.snapshot();
    this.deadline = null;
    this.handlers.limits.isClosing = false;
    this.handlers.limits.endsConnections = false;
    this.refusesRequests = false;
    this.hasStopped = false;
    this.isFollowed = BunHttpServer.requestStart.hasSubscribers;

    try {
      this.server = this.serve(ListenAddress.read(target, hostname));
      this.contexts.set(this.server, this.runAsStarted);
    } catch (error) {
      // net.Server reports bind errors asynchronously; Nest's listen() waits for that
      queueMicrotask(() => this.emit(BunHttpServer.events.error, error));

      return this;
    }

    queueMicrotask(() => {
      this.emit(BunHttpServer.events.listening);
      onListening?.();
    });

    return this;
  }

  /** The path of a Unix socket, or an address with its port. */
  public address(): BunHttpServerAddress | string | null {
    return this.server?.address ?? null;
  }

  /** Takes no new connections and closes the open ones once their requests are answered or time is up. */
  public close(callback?: () => void): this {
    // Without one it is behind a server of node:http, or for inject()
    this.stopped = this.server === null ? this.tellIdle(this.stopped) : this.stop(this.server);

    this.server = null;
    void this.callOnceStopped(callback);

    return this;
  }

  /**
   * What Bun has taken for gateways, which it cannot change; null before it listens.
   *
   * @internal
   */
  public get gatewayLimits(): GatewayLimits | null {
    return this.listening ? this.takenForGateways : null;
  }

  /**
   * The application closes: from here on all share one deadline.
   *
   * @internal
   */
  public announceClose(endsConnections: boolean): void {
    this.handlers.limits.isClosing = true;
    this.handlers.limits.endsConnections = endsConnections;
  }

  /**
   * When closing has to be over, from the first who asks on: gateways close before the server.
   * One that closes alone, while the application goes on, takes nothing from the time of others.
   *
   * @internal
   */
  public openDeadline(): number {
    const deadline = this.deadline ?? performance.now() + this.handlers.shutdownTimeout;

    if (this.handlers.limits.isClosing) this.deadline = deadline;

    return deadline;
  }

  /**
   * For a server that closes together with that of an application.
   *
   * @internal
   */
  public closeBy(deadline: number): void {
    this.deadline = deadline;
  }

  /**
   * Refuses requests while gateways of a closing application still say goodbye.
   *
   * @internal
   */
  public refuseWhenClosing(): void {
    if (this.handlers.limits.isClosing) this.refuseRequests();
  }

  /**
   * For requests that do not come through this server.
   *
   * @internal
   */
  public get isRefusing(): boolean {
    return this.refusesRequests;
  }

  /**
   * Runs it in the context the server of a request was started in, not in that of who cuts the request.
   *
   * @internal
   */
  public runOutside(server: object, act: () => void): void {
    const run = this.contexts.get(server);

    if (run === undefined) act();
    else run(act);
  }

  /**
   * Answers every new request with a 503; those running and open WebSockets go on.
   *
   * @internal
   */
  public refuseRequests(): void {
    this.refusesRequests = true;

    this.runAsStarted(() =>
      this.server?.reload({
        websocket: this.gatewayHandler?.websocket ?? {},
        routes: {},
        fetch: () => BunHttpServer.buildUnavailable(),
      }),
    );
  }

  /**
   * As NodeAdapter answers; a balancer that sees the closed connection goes elsewhere
   *
   * @internal
   */
  public static buildUnavailable(): Response {
    return new Response('Service Unavailable', {
      status: HttpStatus.SERVICE_UNAVAILABLE,
      headers: {
        [HttpHeader.connection]: 'close',
        [HttpHeader.contentType]: MediaType.plainText,
      },
    });
  }

  private serve(target: ListenTarget): BunServer {
    const handlers = this.handlers;
    const tls = handlers.readTls();
    const websocket = this.gatewayHandler?.websocket ?? {};
    const { maxPayloadLength = 0, perMessageDeflate = false } = websocket;

    this.takenForGateways = {
      maxBody: this.readMaxBodySize(),
      maxPayload: maxPayloadLength,
      compresses: perMessageDeflate !== false,
    };

    return Bun.serve({
      ...target,
      websocket,
      ...(tls === null ? {} : { tls }),
      development: false,
      idleTimeout: handlers.limits.idle,
      maxRequestBodySize: this.readMaxBodySize(),
      routes: handlers.buildRoutes(),
      fetch: (request, server) => handlers.fetch(request, server),

      // Errors outside Nest's exception layer: no stack trace leaves the server
      error: (error) => {
        this.logger.error(error);

        return new Response(null, { status: HttpStatus.INTERNAL_SERVER_ERROR });
      },
    });
  }

  // Socket.IO takes messages as bodies too
  private readMaxBodySize(): number {
    return Math.max(
      BunHttpServer.defaultMaxBodySize,
      this.handlers.readMaxBodySize(),
      this.gatewayHandler?.websocket.maxPayloadLength ?? 0,
    );
  }

  private async callOnceStopped(callback: (() => void) | undefined): Promise<void> {
    await this.stopped;
    callback?.();
  }

  private async stop(server: BunServer): Promise<void> {
    // It may listen again before the old server is done
    const { runAsStarted } = this;

    if (this.handlers.shutdownTimeout > 0) await this.drain(server);

    // It tells the requests it cuts within the call
    await runAsStarted(() => server.stop(true));

    await this.tellIdle();
    this.emit(BunHttpServer.events.close);
  }

  // They and clients of WebSocket hear of it in the next tick, and close() must not be over before
  private async tellIdle(stopped?: Promise<void>): Promise<void> {
    await stopped;

    // It may listen again by now
    this.hasStopped = this.server === null;
    IdleConnections.check();

    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  }

  private static async waitForAnswers(server: BunServer, deadline: number): Promise<void> {
    while (server.pendingRequests > 0 && performance.now() < deadline) {
      // oxlint-disable-next-line no-await-in-loop -- Bun has no event for the last answer
      await Bun.sleep(BunHttpServer.drainCheckMs);
    }
  }

  /**
   * A large file or stream goes out: Bun counts its request as answered before the last byte.
   *
   * @internal
   */
  public noteLargeAnswer(): void {
    this.hasSentLarge = true;
  }

  // Not Bun.sleep(), which would keep the process for the rest of the time
  private static async waitUntil(stopped: Promise<void>, deadline: number): Promise<void> {
    const isOver = Promise.withResolvers<void>();
    const left = Math.max(0, deadline - performance.now());

    const timer = Number.isFinite(left)
      ? setTimeout(isOver.resolve, Math.min(left, TimeLimits.longestTimer))
      : undefined;

    await Promise.race([stopped, isOver.promise]);
    clearTimeout(timer);
  }

  // Without any limit a connection that never sends a request would hold close() for good
  private limitWait(deadline: number): number {
    const isEndless = !Number.isFinite(deadline) && this.handlers.limits.idle === TimeLimits.none;

    return isEndless ? performance.now() + TimeLimits.longestTakeMs : deadline;
  }

  // stop() alone would also wait for connections that never sent a request, so it does only after large answers
  private async drain(server: BunServer): Promise<void> {
    const deadline = this.openDeadline();

    // stop() closes each connection after its answer, so nobody would get the 503
    if (this.refusesRequests && server.pendingRequests > 0) {
      await BunHttpServer.waitForAnswers(server, deadline);
      await Bun.sleep(BunHttpServer.lastRequestMs);
    }

    const stopped = server.stop();

    await BunHttpServer.waitForAnswers(server, deadline);

    if (this.hasSentLarge) await BunHttpServer.waitUntil(stopped, this.limitWait(deadline));

    if (server.pendingRequests > 0) {
      this.logger.warn(`Requests dropped after shutdownTimeout: ${server.pendingRequests}`);
    }
  }
}
