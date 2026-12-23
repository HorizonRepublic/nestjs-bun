import type { BunHttpRequest } from '@nestjs-bun/platform';

import type { BunWsClient } from '../adapters/bun-ws-client.ts';
import type { HandleProtocols, VerifyClient } from './options.ts';

/** Options of `new BunSubscriptionServer(options)`, by the names of the "ws" package. */
export interface SubscriptionServerOptions {
  /** Where the subscriptions are; the path of GraphQL by default. */
  path?: string;

  /** Largest message in bytes: 1 MiB by default, and never more than the adapter takes. */
  maxPayload?: number;
  verifyClient?: VerifyClient;
  handleProtocols?: HandleProtocols;
}

/** Called once the client is connected. */
export type UpgradeCallback = (client: BunWsClient, request: BunHttpRequest) => void;
