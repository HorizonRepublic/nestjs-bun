import { EventEmitter } from 'node:events';

import { HttpStatus, Logger } from '@nestjs/common';

import { ServerAlreadyListeningError } from '../errors/server-already-listening.error.ts';
import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import type {
  BunHttpServerAddress,
  BunServeHandlers,
  GatewayHandler,
  ListenCallback,
} from '../types/http-server.ts';
import type { BunServer } from '../types/route.ts';
import { HttpHeader } from './utils/http-header.ts';
import { MediaType } from './utils/media-type.ts';
import { TimeLimits } from './utils/time-limits.ts';

/**
 * What `app.getHttpServer()` returns: starts and stops `Bun.serve` with the
 * `net.Server` calls that Nest and supertest make.
 */
export class BunHttpServer extends EventEmitter {
  // The net.Server events that Nest and supertest listen for
  private static readonly events = {
    error: 'error',
    listening: 'listening',
    close: 'close',
  } as const;

  // EventEmitter's own, sent before a listener is added
  private static readonly newListener = 'newListener';

  /** Milliseconds: well under the 30 s that Kubernetes gives a container to stop. */
  public static readonly defaultShutdownTimeout = 10_000;

  // Bun's own default; it also bounds a body the handler reads by itself
  private static readonly defaultMaxBodySize = 128 * 2 ** 20;

  // How often close() looks whether the last answers are out
  private static readonly drainCheckMs = 10;

  private readonly logger = new Logger(BunHttpServer.name);
  private server: BunServer | null = null;
  private gatewayHandler: GatewayHandler | null = null;
  private stopped: Promise<void> = Promise.resolve();

  public constructor(private readonly handlers: BunServeHandlers) {
    super();
    this.on(BunHttpServer.newListener, BunHttpServer.assertEmitted);
  }

  // Others would wait forever, such as "upgrade": handleGateways() is for that
  private static assertEmitted(this: void, event: string | symbol): void {
    const emitted: readonly unknown[] = Object.values(BunHttpServer.events);

    if (emitted.includes(event)) return;

    throw new UnsupportedFeatureError(`The "${String(event)}" event of the HTTP server`);
  }

  /** Milliseconds, by Node's name for the `idleTimeout` option; counts from the next answer. */
  public get keepAliveTimeout(): number {
    return TimeLimits.toMilliseconds(this.handlers.limits.idle);
  }

  public set keepAliveTimeout(milliseconds: number) {
    this.handlers.limits.setIdle(milliseconds);
  }

  /** Milliseconds, by Node's name for the `bodyTimeout` option. */
  public get requestTimeout(): number {
    return TimeLimits.toMilliseconds(this.handlers.limits.body);
  }

  public set requestTimeout(milliseconds: number) {
    this.handlers.limits.setBody(milliseconds);
  }

  public get gateways(): GatewayHandler | null {
    return this.gatewayHandler;
  }

  /** Lets one handler take requests and WebSockets; Bun wants to know before it listens. */
  public handleGateways(handler: GatewayHandler): void {
    if (this.server !== null) throw new ServerAlreadyListeningError();
    if (this.gatewayHandler !== null) throw new UnsupportedFeatureError('A second gateway handler');

    this.gatewayHandler = handler;
  }

  public get listening(): boolean {
    return this.server !== null;
  }

  public listen(
    port: number | string | undefined,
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

    try {
      this.server = this.serve(BunHttpServer.readPort(port), hostname);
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

  public address(): BunHttpServerAddress | null {
    return this.server?.address ?? null;
  }

  /** Takes no new connections and closes the open ones once their requests are answered or time is up. */
  public close(callback?: () => void): this {
    if (this.server !== null) this.stopped = this.stop(this.server);

    this.server = null;
    void this.callOnceStopped(callback);

    return this;
  }

  /** Answers every new request with a 503; those running and open WebSockets go on. */
  public refuseRequests(): void {
    this.server?.reload({
      websocket: this.gatewayHandler?.websocket ?? {},
      routes: {},
      fetch: () => BunHttpServer.buildUnavailable(),
    });
  }

  // As NodeAdapter answers; a balancer that sees the closed connection goes elsewhere
  private static buildUnavailable(): Response {
    return new Response('Service Unavailable', {
      status: HttpStatus.SERVICE_UNAVAILABLE,
      headers: {
        [HttpHeader.connection]: 'close',
        [HttpHeader.contentType]: MediaType.plainText,
      },
    });
  }

  // As net.Server does, no port is any free one; "PORT" is often unset
  private static readPort(port: number | string | undefined): number {
    const number = Number(port ?? 0);

    if (Number.isNaN(number)) throw new UnsupportedFeatureError('listen() without a port number');

    return number;
  }

  private serve(port: number, hostname: string | undefined): BunServer {
    const handlers = this.handlers;

    return Bun.serve({
      port,
      ...(hostname === undefined ? {} : { hostname }),
      websocket: this.gatewayHandler?.websocket ?? {},
      ...(handlers.tls === null ? {} : { tls: handlers.tls }),
      development: false,
      idleTimeout: handlers.limits.idle,
      maxRequestBodySize: Math.max(BunHttpServer.defaultMaxBodySize, handlers.readMaxBodySize()),
      routes: handlers.buildRoutes(),
      fetch: (request, server) => handlers.fetch(request, server),

      // Errors outside Nest's exception layer: no stack trace leaves the server
      error: (error) => {
        this.logger.error(error);

        return new Response(null, { status: HttpStatus.INTERNAL_SERVER_ERROR });
      },
    });
  }

  private async callOnceStopped(callback: (() => void) | undefined): Promise<void> {
    await this.stopped;
    callback?.();
  }

  private async stop(server: BunServer): Promise<void> {
    if (this.handlers.shutdownTimeout > 0) await this.drain(server);

    await server.stop(true);
    this.emit(BunHttpServer.events.close);
  }

  // stop() alone would also wait for connections that never sent a request
  private async drain(server: BunServer): Promise<void> {
    const deadline = performance.now() + this.handlers.shutdownTimeout;

    void server.stop();

    while (server.pendingRequests > 0 && performance.now() < deadline) {
      // oxlint-disable-next-line no-await-in-loop -- Bun has no event for the last answer
      await Bun.sleep(BunHttpServer.drainCheckMs);
    }

    if (server.pendingRequests > 0) {
      this.logger.warn(`Requests dropped after shutdownTimeout: ${server.pendingRequests}`);
    }
  }
}
