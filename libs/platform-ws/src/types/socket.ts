import type { BunHttpRequest } from '@nestjs-bun/platform';

import type { BunWsClient } from '../adapters/bun-ws-client.ts';
import type { BunWsServer } from '../adapters/bun-ws-server.ts';
import type { WsSendCallback } from './message.ts';

/** What Bun keeps with each connection. */
export interface SocketData {
  readonly server: BunWsServer;

  /** Until the gateway has seen it: a client decides how large its headers are. */
  request: BunHttpRequest | null;
  readonly protocol: string;
  client: BunWsClient | null;
}

/** What to call once the client has read so many of the bytes that waited for it. */
export interface WaitingCallback {
  readonly callback: WsSendCallback;
  readonly end: number;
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

/** Close codes from the first to the last. */
export interface CodeRange {
  readonly first: number;
  readonly last: number;
}

/** What a client is closed with. */
export interface Goodbye {
  readonly code: number | undefined;
  readonly reason: string | undefined;
}
