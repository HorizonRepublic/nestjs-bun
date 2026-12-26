import type { Logger } from '@nestjs/common';
import type { IoAdapter } from '@nestjs/platform-socket.io';

/**
 * A client, as the `socket.io` package gives it.
 *
 * @publicApi
 */
export type IoClient = Parameters<IoAdapter['bindMessageHandlers']>[0];

/**
 * What Nest knows of a method with `@SubscribeMessage()`: its event and how to call it.
 *
 * @publicApi
 */
export type IoMessageHandler = Parameters<IoAdapter['bindMessageHandlers']>[1][number];

/** What the adapter, or a subclass of it, decides about the messages of a client. */
export interface MessageRules {
  readonly maxConcurrentMessages: number;
  readonly maxWaitingMessages: number;
  readonly logger: Logger;

  mapPayload(payload: unknown): ReturnType<IoAdapter['mapPayload']>;

  /** Disconnects a client with too many messages waiting. */
  onOverflow(message: unknown): void;
}
