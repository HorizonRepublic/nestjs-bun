import type { BunHttpRequest } from '@nestjs-bun/platform';

import type { BunWsClient } from '../adapters/bun-ws-client.ts';
import type { BunWsServer } from '../adapters/bun-ws-server.ts';

/** What Bun keeps with each connection. */
export interface SocketData {
  readonly server: BunWsServer;

  /** Until the gateway has seen it: a client decides how large its headers are. */
  request: BunHttpRequest | null;
  readonly protocol: string;
  client: BunWsClient | null;
}

/** Bun's side of a connection. */
export type BunSocket = Bun.ServerWebSocket<SocketData> & {
  /** Stops reading from the client; Bun has it, its types do not. */
  pause(): void;
  resume(): void;
};

/** The part of it that a queue of messages needs. */
export type QueueSocket = Pick<
  BunSocket,
  'getBufferedAmount' | 'pause' | 'ping' | 'readyState' | 'resume' | 'send' | 'terminate'
>;
