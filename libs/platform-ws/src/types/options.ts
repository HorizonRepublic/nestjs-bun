import type { AllowedOrigins, BunHttpRequest, BunTrustProxy } from '@nestjs-bun/platform';

import type { WsMessageParser } from './message.ts';

/**
 * Options of `new BunWsAdapter(app, options)`; those of Nest's WsAdapter keep their names.
 *
 * @publicApi
 */
export interface BunWsAdapterOptions {
  /** Reads an event from a message; JSON like `{ "event": "chat", "data": 1 }` by default. */
  messageParser?: WsMessageParser;

  /** Messages of one client handled at the same time, 1000 by default; the others wait. */
  maxConcurrentMessages?: number;

  /** Largest message a client may send, in bytes: 1 MiB by default. A gateway may set its own. */
  maxPayload?: number;

  /** Bytes that may wait for a client that does not read before it is dropped: 16 MiB by default. */
  maxSendBufferSize?: number;

  /**
   * Milliseconds without a sign of a client before it is dropped, pings included:
   * 120,000 by default, from 1000 to 960,000; 0 for no limit.
   */
  idleTimeout?: number;

  /** Compresses messages sent with `{ compress: true }` for clients that can. Off by default. */
  perMessageDeflate?: boolean;

  /**
   * Other origins whose pages may connect, such as "https://app.example.com"; "*" for all.
   * By default only pages of the own host: browsers send cookies along, and CORS does not apply.
   * Not an option of a gateway: Nest ignores those of a second gateway on the same path.
   */
  allowedOrigins?: AllowedOrigins;

  /** Whether `app.close()` lets running handlers finish. Off by default. */
  gracefulShutdown?: boolean;

  /** Milliseconds it waits for them, 10,000 by default. */
  gracePeriod?: number;

  /** For gateways on a port of their own; the others follow BunAdapter. */
  trustProxy?: BunTrustProxy;
}

/**
 * What a client asks for when it connects.
 *
 * @publicApi
 */
export interface HandshakeInfo {
  readonly origin: string | undefined;
  readonly secure: boolean;
  readonly req: BunHttpRequest;
}

/**
 * Answers for a `verifyClient` that takes a callback.
 *
 * @publicApi
 */
export type VerifyCallback = (
  isAllowed: boolean,
  status?: number,
  message?: string,
  headers?: Record<string, string>,
) => void;

/**
 * Lets a client in or not; with one parameter it returns the answer or a promise of it.
 *
 * @publicApi
 */
export type VerifyClient = (info: HandshakeInfo, callback: VerifyCallback) => unknown;

/**
 * Picks one of the subprotocols a client offers.
 *
 * @publicApi
 */
export type HandleProtocols = (protocols: Set<string>, request: BunHttpRequest) => string | false;

/**
 * Options of `@WebSocketGateway(port, options)`, by the names of the "ws" package.
 *
 * @publicApi
 */
export interface BunGatewayOptions {
  /** "/" by default; matched exactly. */
  path?: string;

  /** The address a port of its own listens on; all by default. */
  host?: string;
  maxPayload?: number;
  verifyClient?: VerifyClient;
  handleProtocols?: HandleProtocols;
}
