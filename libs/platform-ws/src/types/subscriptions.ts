import type { BunHttpRequest } from '@nestjs-bun/platform';

import type { BunWsClient } from '../adapters/bun-ws-client.ts';
import type { BunWsAdapterOptions, HandleProtocols, VerifyClient } from './options.ts';

/**
 * Options of `new BunSubscriptionServer(options)`, by the names of the "ws" package.
 *
 * @publicApi
 */
export interface SubscriptionServerOptions {
  /** Where the subscriptions are; the path of GraphQL by default. */
  path?: string;

  /** Largest message in bytes: 1 MiB by default, and never more than the adapter takes. */
  maxPayload?: number;

  /** What Nest asks of a server of your own; it is always so here. */
  noServer?: true;
  verifyClient?: VerifyClient | false | null;
  handleProtocols?: HandleProtocols | false | null;
}

/**
 * Options of `BunSubscriptionServer.attach(app, options)`; they mean what they do for BunWsAdapter.
 *
 * @publicApi
 */
export type SubscriptionAttachOptions = Pick<
  BunWsAdapterOptions,
  | 'allowedOrigins'
  | 'maxPayload'
  | 'maxSendBufferSize'
  | 'stalledBufferSize'
  | 'stalledTimeout'
  | 'perMessageDeflate'
>;

/**
 * Called once the client is connected.
 *
 * @publicApi
 */
export type UpgradeCallback = (client: BunWsClient, request: BunHttpRequest) => void;
