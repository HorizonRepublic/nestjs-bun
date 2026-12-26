import type { INestApplication } from '@nestjs/common';

import type { BunHttpRequest } from '@nestjs-bun/platform';
import { OptionNames, OriginPolicy } from '@nestjs-bun/platform/internal';

import { ForeignSocketError } from '../errors/foreign-socket.error.ts';
import { MissingBunServerError } from '../errors/missing-bun-server.error.ts';
import type {
  SubscriptionAttachOptions,
  SubscriptionServerOptions,
  UpgradeCallback,
} from '../types/subscriptions.ts';
import type { BunWsClient } from './bun-ws-client.ts';
import { BunWsServer } from './bun-ws-server.ts';
import { Handshake } from './handshake.ts';
import { UpgradeRouter } from './upgrade-router.ts';
import { UpgradeSocket } from './upgrade-socket.ts';
import { BunServerGuard } from './utils/bun-server.ts';
import { WsLimits } from './utils/ws-limits.ts';

/**
 * Serves GraphQL subscriptions, in place of a `WebSocketServer` of the "ws" package.
 *
 * @example
 * subscriptions: { 'graphql-ws': { server: new BunSubscriptionServer() } }
 *
 * @publicApi
 */
export class BunSubscriptionServer extends BunWsServer {
  /** `graphql-ws` sets its `handleProtocols` here. */
  public readonly options: SubscriptionServerOptions & { readonly noServer: true };

  private static readonly names = new OptionNames<SubscriptionServerOptions>(
    'BunSubscriptionServer',
    { path: true, maxPayload: true, noServer: true, verifyClient: true, handleProtocols: true },
  );

  private static readonly attachNames = new OptionNames<SubscriptionAttachOptions>(
    'BunSubscriptionServer.attach()',
    {
      allowedOrigins: true,
      maxPayload: true,
      maxSendBufferSize: true,
      stalledBufferSize: true,
      stalledTimeout: true,
      perMessageDeflate: true,
    },
  );

  private readonly callbacks = new WeakMap<BunHttpRequest, UpgradeCallback>();

  public constructor(options: SubscriptionServerOptions = {}) {
    BunSubscriptionServer.names.assertKnown(options);

    const ownOptions = { ...options, noServer: true } as const;
    const { path = '', maxPayload = WsLimits.defaultMaxPayload } = options;

    super(path, WsLimits.checkPayload(maxPayload), new Handshake(ownOptions));
    this.options = ownOptions;
  }

  /**
   * Opens the server of an application for subscriptions when `BunWsAdapter` does not do it:
   * next to Socket.IO, or without gateways. Call it before the application starts.
   * Gateways still need an adapter of ours: with it, Nest's own would start and serve nobody.
   *
   * @example
   * app.useWebSocketAdapter(new BunIoAdapter(app));
   * BunSubscriptionServer.attach(app, { allowedOrigins: ['https://app.example.com'] });
   */
  public static attach(app: INestApplication, options: SubscriptionAttachOptions = {}): void {
    BunSubscriptionServer.attachNames.assertKnown(options);

    const server: unknown = app.getHttpServer();

    if (!BunServerGuard.accepts(server)) {
      throw new MissingBunServerError(BunSubscriptionServer.name);
    }

    server.handleGateways(
      new UpgradeRouter(new WsLimits(options), new OriginPolicy(options.allowedOrigins)),
    );
  }

  /** What Nest calls for an "upgrade" request to the path of GraphQL. */
  public handleUpgrade(
    request: BunHttpRequest,
    socket: unknown,
    _head: unknown,
    callback: UpgradeCallback,
  ): void {
    if (!(socket instanceof UpgradeSocket)) throw new ForeignSocketError();

    this.callbacks.set(request, callback);
    socket.claim(this);
  }

  /** @internal */
  protected override greet(client: BunWsClient, request: BunHttpRequest): void {
    this.callbacks.get(request)?.(client, request);
  }
}
