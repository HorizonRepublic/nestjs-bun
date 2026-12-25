import type { IoAdapter } from '@nestjs/platform-socket.io';

import type { BunTrustProxy } from '@nestjs-bun/platform';

/**
 * The server of the `socket.io` package that Nest's adapter creates.
 *
 * @publicApi
 */
export type IoServer = ReturnType<IoAdapter['createIOServer']>;

/**
 * Options of `@WebSocketGateway(port, options)` that go to the server.
 *
 * @publicApi
 */
export type IoServerOptions = NonNullable<Parameters<IoAdapter['createIOServer']>[1]>;

/** Options of Nest's IoAdapter. */
type NestIoAdapterOptions = NonNullable<ConstructorParameters<typeof IoAdapter>[1]>;

/**
 * Options of `new BunIoAdapter(app, options)`; those of Nest's IoAdapter keep their names.
 *
 * @publicApi
 */
export interface BunIoAdapterOptions extends NestIoAdapterOptions {
  /** Bytes that may wait for a client before the next message drops it: 64 MiB by default. */
  maxSendBufferSize?: number;

  /** Bytes that may wait for a WebSocket client that does not catch up: 8 MiB by default. */
  stalledBufferSize?: number;

  /**
   * Milliseconds in which less has to wait for such a client than before, or it is dropped:
   * 10,000 by default, from 1000; 0 for never.
   */
  stalledTimeout?: number;

  /** For gateways on a port of their own; the others follow BunAdapter. */
  trustProxy?: BunTrustProxy;
}
