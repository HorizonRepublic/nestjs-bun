import type { BunHttpRequest } from '@nestjs-bun/platform';

import { ForeignSocketError } from '../errors/foreign-socket.error.ts';
import type { SubscriptionServerOptions, UpgradeCallback } from '../types/subscriptions.ts';
import type { BunWsClient } from './bun-ws-client.ts';
import { BunWsServer } from './bun-ws-server.ts';
import { Handshake } from './handshake.ts';
import { UpgradeSocket } from './upgrade-socket.ts';
import { WsLimits } from './utils/ws-limits.ts';

/**
 * Serves GraphQL subscriptions, in place of a `WebSocketServer` of the "ws" package.
 *
 * @example
 * subscriptions: { 'graphql-ws': { server: new BunSubscriptionServer() } }
 */
export class BunSubscriptionServer extends BunWsServer {
  /** `graphql-ws` sets its `handleProtocols` here. */
  public readonly options: SubscriptionServerOptions & { readonly noServer: true };

  private readonly callbacks = new WeakMap<BunHttpRequest, UpgradeCallback>();

  public constructor(options: SubscriptionServerOptions = {}) {
    const ownOptions = { ...options, noServer: true } as const;
    const { path = '', maxPayload = WsLimits.defaultMaxPayload } = options;

    super(path, WsLimits.checkPayload(maxPayload), new Handshake(ownOptions));
    this.options = ownOptions;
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
  public override connect(client: BunWsClient, request: BunHttpRequest): void {
    this.clients.add(client);
    this.callbacks.get(request)?.(client, request);
  }
}
