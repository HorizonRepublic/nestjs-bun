import { Logger } from '@nestjs/common';
import type { INestApplicationContext, WsMessageHandler } from '@nestjs/common';
import { normalizePath } from '@nestjs/common/internal';
import { AbstractWsAdapter } from '@nestjs/websockets';

import type { Observable } from 'rxjs';

import { BunAdapter, GatewayPortError } from '@nestjs-bun/platform';
import type { BunHttpServer } from '@nestjs-bun/platform';
import { OriginPolicy, ProxyTrust } from '@nestjs-bun/platform/internal';

import { GatewayConflictError } from '../errors/gateway-conflict.error.ts';
import { MissingBunServerError } from '../errors/missing-bun-server.error.ts';
import { UnsupportedGatewayOptionError } from '../errors/unsupported-gateway-option.error.ts';
import { UnsupportedMethodError } from '../errors/unsupported-method.error.ts';
import type { WsMessageParser } from '../types/message.ts';
import type { BunGatewayOptions, BunWsAdapterOptions } from '../types/options.ts';
import { BunWsClient } from './bun-ws-client.ts';
import { BunWsServer } from './bun-ws-server.ts';
import { Farewell } from './farewell.ts';
import { Handshake } from './handshake.ts';
import { UpgradeRouter } from './upgrade-router.ts';
import { BunServerGuard } from './utils/bun-server.ts';
import { WsLimits } from './utils/ws-limits.ts';

/** A port that only gateways use. */
interface OwnPort {
  readonly host: string | undefined;
  readonly router: UpgradeRouter;
  readonly http: BunAdapter;
}

/**
 * Serves Nest's WebSocket gateways on Bun: `app.useWebSocketAdapter(new BunWsAdapter(app))`.
 *
 * @publicApi
 */
export class BunWsAdapter extends AbstractWsAdapter {
  // Nest's port for "the one of the application"
  private static readonly sharedPort = 0;

  // What the "ws" package answers a plain request with; HttpStatus of Nest lacks it
  private static readonly upgradeRequired = 426;

  private static readonly knownOptions: Readonly<Record<keyof BunGatewayOptions, true>> = {
    path: true,
    host: true,
    maxPayload: true,
    verifyClient: true,
    handleProtocols: true,
  };

  // Where one would think that a client is checked, or how to get the same
  private static readonly hints: Readonly<Record<string, string>> = {
    allowedOrigins: 'set it for the whole adapter',
    allowRequest: 'check clients with "verifyClient"',
    cors: 'browsers do not apply CORS to WebSocket, so set "allowedOrigins" of the adapter',
    namespace: 'it belongs to Socket.IO, so use "path"',
    perMessageDeflate: 'set it for the whole adapter',
  };

  private static readonly unknownMethod = 'bindMessageHandler';

  private readonly logger = new Logger(BunWsAdapter.name);
  private readonly limits: WsLimits;
  private readonly origins: OriginPolicy;
  private readonly ownPorts = new Map<number, OwnPort>();
  private sharedRouter: UpgradeRouter | null = null;

  public constructor(
    app?: INestApplicationContext | BunHttpServer,
    private readonly options: BunWsAdapterOptions = {},
  ) {
    super(app);
    this.limits = new WsLimits(options);

    // Now, not when a gateway needs it: a wrong one has to stop the start
    ProxyTrust.assertValid(options.trustProxy, BunWsAdapter.name);
    this.origins = new OriginPolicy(options.allowedOrigins);

    this.openForUpgrades(this.httpServer);
  }

  // Now, as GraphQL adds its listener of "upgrade" before the first gateway is created
  private openForUpgrades(server: unknown): void {
    const isFree = BunServerGuard.accepts(server) && !server.listening && server.gateways === null;

    if (isFree) this.shareRouter();
  }

  public override create(port: number, options: BunGatewayOptions = {}): BunWsServer {
    const server = this.createWithoutListener(options);

    if (port === BunWsAdapter.sharedPort) this.share(server, options);
    else this.serveOwnPort(port, server, options.host);

    return server;
  }

  /** The server of a gateway in an application without HTTP, which no client can reach. */
  public override createWithoutListener(options: BunGatewayOptions = {}): BunWsServer {
    BunWsAdapter.assertKnownOptions(options);
    this.assertKnownMethods();

    const { maxPayload = this.limits.maxPayload } = options;

    return new BunWsServer(
      normalizePath(options.path),
      WsLimits.checkPayload(maxPayload),
      new Handshake(options),
    );
  }

  // Of a subclass written for WsAdapter: never called here, it could be a check of the messages
  private assertKnownMethods(): void {
    const isCalled = this.bindMessageHandlers !== BunWsAdapter.prototype.bindMessageHandlers;

    if (!isCalled && BunWsAdapter.unknownMethod in this) {
      throw new UnsupportedMethodError(BunWsAdapter.unknownMethod);
    }
  }

  // One that does nothing could be the check that keeps strangers out
  private static assertKnownOptions(options: BunGatewayOptions): void {
    for (const [name, value] of Object.entries(options)) {
      if (value === undefined || Object.hasOwn(BunWsAdapter.knownOptions, name)) continue;

      const hint = BunWsAdapter.hints[name] ?? 'remove it';

      throw new UnsupportedGatewayOptionError(name, hint);
    }
  }

  private share(
    server: BunWsServer,
    { maxPayload = this.options.maxPayload }: BunGatewayOptions,
  ): void {
    const router = this.shareRouter();

    // Bun takes the limit once, when the application begins to listen
    const taken = BunServerGuard.accepts(this.httpServer) ? this.httpServer.gatewayLimits : null;

    if (taken && maxPayload !== undefined && server.maxPayload > taken.maxPayload) {
      throw new GatewayConflictError(
        'Declare the gateway with the largest "maxPayload" before the application listens.',
      );
    }

    router.add(server);
  }

  private shareRouter(): UpgradeRouter {
    if (this.sharedRouter !== null) return this.sharedRouter;

    const server: unknown = this.httpServer;

    if (!BunServerGuard.accepts(server)) throw new MissingBunServerError(BunWsAdapter.name);

    const router = new UpgradeRouter(this.limits, this.origins);

    server.handleGateways(router);
    this.sharedRouter = router;

    return router;
  }

  private serveOwnPort(port: number, server: BunWsServer, host: string | undefined): void {
    const known = this.ownPorts.get(port);

    if (known === undefined) {
      this.openPort(port, server, host);

      return;
    }

    // The port listens already, on what its first gateway has asked for
    if (host !== known.host) {
      throw new GatewayConflictError(`Gateways on port ${port} need the same "host".`);
    }

    if (server.maxPayload > known.router.maxPayload) {
      throw new GatewayConflictError(
        `Declare the gateway with the largest "maxPayload" on port ${port} first.`,
      );
    }

    known.router.add(server);
  }

  private openPort(port: number, server: BunWsServer, host: string | undefined): void {
    const { trustProxy = false } = this.options;
    const router = new UpgradeRouter(this.limits, this.origins);
    const http = new BunAdapter({ trustProxy });

    router.add(server);
    http.initHttpServer({});

    http.setNotFoundHandler((_request, response) => {
      response.status(BunWsAdapter.upgradeRequired).send('Upgrade Required');
    });

    const httpServer = http.getHttpServer();

    httpServer.on('error', (error: unknown) => {
      this.logger.error(error);
    });

    httpServer.handleGateways(router);
    httpServer.listen(port, host);

    // Bun binds at once; only the "error" event with the reason comes later
    if (!httpServer.listening) throw new GatewayPortError(port);

    this.ownPorts.set(port, { host, router, http });
  }

  /** Reads the messages of the clients that connect from now on. */
  public setMessageParser(parser: WsMessageParser): void {
    this.limits.setParser(parser);
  }

  public override bindClientDisconnect(client: BunWsClient, callback: () => void): void {
    client.once(BunWsClient.events.close, callback);
  }

  public override bindMessageHandlers(
    client: BunWsClient,
    handlers: WsMessageHandler[],
    transform?: (data: unknown) => Observable<unknown>,
  ): void {
    // Nest's own transform does what the queue does faster; that of a subclass has to run
    const isOverridden = this.bindMessageHandlers !== BunWsAdapter.prototype.bindMessageHandlers;

    BunWsClient.readQueue(client).bind(
      new Map(
        handlers.map(({ message, callback }) => [
          message,
          isOverridden && transform !== undefined
            ? (...args: Parameters<typeof callback>): Observable<unknown> =>
                transform(callback(...args))
            : callback,
        ]),
      ),
    );
  }

  public override async close(server: BunWsServer): Promise<void> {
    server.close();

    if (this.limits.gracePeriod !== null) {
      await new Farewell(server.clients, this.limits.gracePeriod).run();
    }

    for (const client of server.clients) BunWsClient.dismiss(client);

    // Their "close" comes in the next tick: the shutdown hooks must not overtake handleDisconnect()
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  }

  public override async dispose(): Promise<void> {
    await Promise.all(this.ownPorts.values().map(({ http }) => http.close()));
    this.ownPorts.clear();
  }
}
