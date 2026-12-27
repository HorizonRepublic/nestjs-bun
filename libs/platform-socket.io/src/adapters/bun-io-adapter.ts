import { Logger } from '@nestjs/common';
import type { INestApplicationContext } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';

import { BunAdapter, BunHttpServer, GatewayPortError } from '@nestjs-bun/platform';
import type { BunTrustProxy } from '@nestjs-bun/platform';
import { OptionNames, ProxyTrust, Time } from '@nestjs-bun/platform/internal';
import type { GatewayLimits } from '@nestjs-bun/platform/internal';

import { GatewayConflictError } from '../errors/gateway-conflict.error.ts';
import { MissingBunServerError } from '../errors/missing-bun-server.error.ts';
import type { SendLimits } from '../types/engine.ts';
import type { IoClient, IoMessageHandler } from '../types/messages.ts';
import type { BunIoAdapterOptions, IoServer, IoServerOptions } from '../types/options.ts';
import { ClientMessages } from './client-messages.ts';
import { EngineRouter } from './engine-router.ts';
import { PacketGuard } from './packet-guard.ts';
import { SocketEngine } from './socket-engine.ts';
import { EngineSettings } from './utils/engine-settings.ts';

/** A port that only gateways use. */
interface OwnPort {
  readonly router: EngineRouter;
  readonly http: BunAdapter;
}

/** Where a server gets its clients from. */
interface Attachment {
  readonly router: EngineRouter;
  readonly engine: SocketEngine;
}

/**
 * Serves Nest's Socket.IO gateways on Bun: `app.useWebSocketAdapter(new BunIoAdapter(app))`.
 *
 * @publicApi
 */
export class BunIoAdapter extends IoAdapter {
  // Nest's port for "the one of the application"
  private static readonly sharedPort = 0;

  private static readonly defaultLimits: SendLimits = {
    maxSendBufferSize: 2 ** 26,
    stalledBufferSize: 2 ** 23,
    stalledTimeout: Time.toMs({ seconds: 30 }),
  };

  private static readonly gatewayOption = 'it is an option of the gateway';

  private static readonly names = new OptionNames<BunIoAdapterOptions>(
    'BunIoAdapter',
    {
      maxConcurrentMessages: true,
      maxWaitingMessages: true,
      maxSendBufferSize: true,
      stalledBufferSize: true,
      stalledTimeout: true,
      trustProxy: true,
    },
    {
      allowedOrigins: 'set "cors" of the gateway',
      cors: BunIoAdapter.gatewayOption,
      maxHttpBufferSize: BunIoAdapter.gatewayOption,
      transports: BunIoAdapter.gatewayOption,
    },
  );

  // Hidden by "#", as a subclass may use the same names for its own
  readonly #log = new Logger(BunIoAdapter.name);
  readonly #ownPorts = new Map<number, OwnPort>();
  readonly #attachments = new WeakMap<object, Attachment>();
  readonly #messages = new WeakMap<IoClient, ClientMessages>();
  readonly #trustProxy: BunTrustProxy;
  readonly #limits: SendLimits;
  #sharedRouter: EngineRouter | null = null;

  // Of the last server that closed, for the ports without an application to ask
  #deadline = 0;

  public constructor(
    app?: INestApplicationContext | BunHttpServer,
    options: BunIoAdapterOptions = {},
  ) {
    super(app, options);
    BunIoAdapter.names.assertKnown(options);
    EngineSettings.assertCount('maxConcurrentMessages', options.maxConcurrentMessages, 1);
    EngineSettings.assertCount('maxWaitingMessages', options.maxWaitingMessages, 0);

    // Now, not when a gateway needs it: a wrong one has to stop the start
    ProxyTrust.assertValid(options.trustProxy, BunIoAdapter.name);

    this.#trustProxy = options.trustProxy ?? false;

    this.#limits = BunIoAdapter.#readLimits(options);
  }

  static #readLimits(options: BunIoAdapterOptions): SendLimits {
    const {
      maxSendBufferSize = BunIoAdapter.defaultLimits.maxSendBufferSize,
      stalledBufferSize = BunIoAdapter.defaultLimits.stalledBufferSize,
      stalledTimeout = BunIoAdapter.defaultLimits.stalledTimeout,
    } = options;

    return {
      maxSendBufferSize: EngineSettings.check('maxSendBufferSize', maxSendBufferSize),
      stalledBufferSize: EngineSettings.check('stalledBufferSize', stalledBufferSize),

      stalledTimeout: EngineSettings.checkTime('stalledTimeout', stalledTimeout),
    };
  }

  /** Subclasses may extend it as that of IoAdapter, such as for `server.adapter()`. */
  public override createIOServer(port: number | undefined, options?: IoServerOptions): IoServer {
    const settings = new EngineSettings(options);

    // Without a port Nest attaches it to nothing, so it takes our engine
    const server = super.createIOServer(undefined, options);

    PacketGuard.protect(server);

    if (port === undefined) return server;

    const engine = new SocketEngine(settings);

    // Without an application it must not open a port that nobody has asked for
    const router =
      port === BunIoAdapter.sharedPort
        ? this.#shareRouter(engine)
        : this.#serveOwnPort(port, engine);

    this.#attachments.set(server, { router, engine });

    // Nest closes no server whose HTTP server is that of the application: without one, none has any
    Reflect.set(server, 'httpServer', null);

    return server.bind(engine.engine);
  }

  #shareRouter(engine: SocketEngine): EngineRouter {
    if (this.#sharedRouter === null) {
      const server: Partial<BunHttpServer> = this.httpServer ?? {};

      if (typeof server.handleGateways !== 'function') throw new MissingBunServerError();

      const router = new EngineRouter(this.#limits);

      server.handleGateways(router);
      this.#sharedRouter = router;
    }

    const taken = this.#application.gatewayLimits ?? null;

    this.#sharedRouter.assertFree(engine);
    BunIoAdapter.#assertFits(engine, taken, 'before the application listens');
    this.#sharedRouter.add(engine);

    return this.#sharedRouter;
  }

  // A server that listens already keeps what the gateways before have asked for
  static #assertFits(engine: SocketEngine, taken: GatewayLimits | null, when: string): void {
    if (taken === null) return;

    // One that polls gets its messages as bodies
    const most = engine.usesWebSocket ? taken.maxPayload : taken.maxBody;

    if (engine.maxPayload > most) {
      throw new GatewayConflictError(
        `Declare the gateway with the largest "maxHttpBufferSize" ${when}.`,
      );
    }

    if (engine.usesWebSocket && engine.compression !== null && !taken.compresses) {
      throw new GatewayConflictError(`Declare the gateway with "perMessageDeflate" ${when}.`);
    }
  }

  #serveOwnPort(port: number, engine: SocketEngine): EngineRouter {
    const known = this.#ownPorts.get(port);

    if (known === undefined) return this.#openPort(port, engine);

    const { router, http } = known;

    router.assertFree(engine);
    BunIoAdapter.#assertFits(engine, http.getHttpServer().gatewayLimits, `on port ${port} first`);
    router.add(engine);

    return router;
  }

  #openPort(port: number, engine: SocketEngine): EngineRouter {
    const router = new EngineRouter(this.#limits);
    const http = new BunAdapter({ trustProxy: this.#trustProxy });

    router.add(engine);
    http.initHttpServer({});

    const httpServer = http.getHttpServer();

    httpServer.on('error', (error: unknown) => {
      this.#log.error(error);
    });

    httpServer.handleGateways(router);
    httpServer.listen(port);

    // Bun binds at once; only the "error" event with the reason comes later
    if (!httpServer.listening) throw new GatewayPortError(port);

    this.#ownPorts.set(port, { router, http });

    return router;
  }

  public override bindMessageHandlers(
    client: IoClient,
    handlers: IoMessageHandler[],
    transform: Parameters<IoAdapter['bindMessageHandlers']>[2],
  ): void {
    // A subclass may pass a transform of its own, which only Nest's way applies
    if (this.bindMessageHandlers !== BunIoAdapter.prototype.bindMessageHandlers) {
      super.bindMessageHandlers(client, handlers, transform);

      return;
    }

    const messages = this.#messages.get(client) ?? this.#watch(client);

    messages.bind(handlers);
  }

  #watch(client: IoClient): ClientMessages {
    const messages = new ClientMessages(client, {
      maxConcurrentMessages: this.maxConcurrentMessages,
      maxWaitingMessages: this.maxWaitingMessages,
      logger: this.logger,
      mapPayload: (payload): ReturnType<IoAdapter['mapPayload']> => this.mapPayload(payload),
      onOverflow: (message): void => {
        this.disconnectOverflowingClient(client, message);
      },
    });

    this.#messages.set(client, messages);

    return messages;
  }

  public override async close(server: IoServer): Promise<void> {
    const attachment = this.#attachments.get(server);

    attachment?.engine.stop();

    // The clients of all gateways and the requests of the application share one time
    this.#deadline = this.#application.openDeadline?.() ?? this.#readOwnDeadline();
    attachment?.engine.engine.lastWrites.hurry(this.#deadline);

    await super.close(server);
    if (attachment !== undefined) await this.#waitForClients(attachment.engine);

    // Only now: until then a new server on the path would get its clients
    attachment?.router.remove(attachment.engine);
  }

  #readOwnDeadline(): number {
    const timeout = this.forceCloseConnections ? 0 : BunHttpServer.defaultShutdownTimeout;

    return performance.now() + timeout;
  }

  async #waitForClients({ engine: { lastWrites } }: SocketEngine): Promise<void> {
    if (!lastWrites.isBusy) return;

    // The shutdown hooks have run already, so no handler may get a request while clients still read
    this.#application.refuseWhenClosing?.();
    await lastWrites.isOver;
  }

  // Without an application there is no server, and another platform has none of ours
  get #application(): Partial<BunHttpServer> {
    return this.httpServer ?? {};
  }

  public override async dispose(): Promise<void> {
    await super.dispose();

    const deadline = this.#application.openDeadline?.() ?? this.#deadline;

    await Promise.all(
      this.#ownPorts.values().map(({ http }) => {
        http.getHttpServer().closeBy(deadline);

        return http.close();
      }),
    );

    this.#ownPorts.clear();
  }
}
