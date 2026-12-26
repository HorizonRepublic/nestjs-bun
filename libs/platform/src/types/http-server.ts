import type { EventEmitter } from 'node:events';

import type { BunHttpRequest } from '../adapters/bun-http-request.ts';
import type { TimeLimits } from '../adapters/utils/time-limits.ts';
import type { BunServer, NativeRoutes } from './route.ts';

/**
 * What `BunHttpServer.address()` returns: Bun's socket address, shaped like `net.AddressInfo`.
 *
 * @publicApi
 */
export type BunHttpServerAddress = Bun.SocketAddress;

/** Takes requests before the routes see them, such as those of Nest gateways. */
export interface GatewayHandler {
  /** Settings and callbacks for `Bun.serve`, read when the server starts. */
  readonly websocket: Bun.WebSocketHandler<unknown>;

  /** Whether the request is its own, WebSocket or not; any other goes on to the routes. */
  serves(path: string, webRequest: Request): boolean;

  /** Whether a socket with this `data` is one of its own. */
  owns(data: unknown): boolean;

  /** Takes the listeners of "upgrade" on the server; without it such a listener is refused. */
  listenForUpgrades?(server: EventEmitter): void;

  /** Gives no answer once `server.upgrade()` took the request: Bun has sent it. */
  handle(
    request: BunHttpRequest,
    webRequest: Request,
    server: BunServer,
    path: string,
  ): Promise<Response | undefined>;
}

/** The adapter's side of the server: routes compiled at start and the fallback handler. */
export interface BunServeHandlers {
  readonly limits: TimeLimits;

  /** Milliseconds close() waits for running requests; 0 drops them at once. */
  readonly shutdownTimeout: number;

  /** Null for plain HTTP; a function, so that no log of the server shows the private key. */
  readTls(): Bun.TLSOptions | null;

  /** The largest body a parser takes, in bytes. */
  readMaxBodySize(): number;
  buildRoutes(): NativeRoutes;
  fetch(request: Request, server: BunServer): Promise<Response | undefined>;
}

/** Called once the server listens; a failure emits "error" instead. */
export type ListenCallback = () => void;

/** What tells how far a WebSocket client is behind. */
export interface WatchedSocket {
  getBufferedAmount(): number;
}

/** What Bun has taken for all gateways of a server; sizes in bytes. */
export interface GatewayLimits {
  readonly maxBody: number;
  readonly maxPayload: number;
  readonly compresses: boolean;
}
