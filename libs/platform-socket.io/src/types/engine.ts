import type { ServerOptions, WebSocketData } from '@socket.io/bun-engine';

import type {
  AllowedOrigins,
  BunHttpRequest,
  BunHttpResponse,
  BunCookieOptions,
} from '@nestjs-bun/platform';
import type { OriginPolicy } from '@nestjs-bun/platform/internal';

import type { SocketEngine } from '../adapters/socket-engine.ts';
import type { SocketFlow } from '../adapters/socket-flow.ts';

/** What Bun keeps for each socket. */
export interface SocketData extends WebSocketData {
  readonly engine: SocketEngine;

  /** It has asked whether it may take over from polling. */
  isProbed: boolean;

  /** How fast the client reads; null until the socket is open. */
  flow: SocketFlow | null;
}

/** What "socket.io" says with each write: the same object for all parts of one message. */
export interface WriteOptions {
  readonly volatile?: boolean;
}

/** What volatile messages need of the engine's client. */
export interface VolatileClient {
  readonly transport: { readonly socket?: Pick<Bun.ServerWebSocket, 'getBufferedAmount'> };
  write(data: unknown, options?: WriteOptions): unknown;
}

/** The part of the engine's client that messages go through. */
export interface EngineClient extends VolatileClient {
  readonly transport: {
    readonly socket?: Pick<Bun.ServerWebSocket<SocketData>, 'data' | 'getBufferedAmount'>;
  };
  readonly writeBuffer: readonly unknown[];
  readonly readyState: string;
  flush(): void;
  listeners(event: string): readonly unknown[];
  on(event: string, listener: (...values: unknown[]) => void): unknown;
  emitReserved(event: string, ...values: unknown[]): unknown;
}

/** The part of a transport of the engine that ends its connection; polling has no socket. */
export interface ClosingTransport {
  readonly socket?: Pick<Bun.ServerWebSocket, 'close' | 'getBufferedAmount' | 'readyState'>;
  doClose(): void;
}

/** What the engine hands over with a request that becomes a WebSocket. */
export interface UpgradeOptions {
  readonly headers: Headers;
  readonly data: WebSocketData;
}

/** Express middleware for `server.engine.use()`. */
export type EngineHandler = (
  request: BunHttpRequest,
  response: BunHttpResponse,
  next: (error?: unknown) => void,
) => unknown;

/** Why a client may not connect, numbered as in engine.io. */
export interface EngineRefusal {
  readonly code: number;
  readonly message: string;
}

/** The two ways a client reaches the server. */
export type TransportName = 'polling' | 'websocket';

/** The `cookie` option: names the client for load balancers. */
export interface EngineCookie {
  readonly name: string;
  readonly options: BunCookieOptions;
}

/** The `perMessageDeflate` option. */
export interface EngineCompression {
  /** Bytes from which a message is compressed. */
  readonly threshold: number;
}

/** The `cors` option, split in who may connect and what browsers are told. */
export interface CorsSettings {
  readonly allowed: AllowedOrigins | undefined;
  readonly headers: ServerOptions['cors'];

  /** What a preflight is answered with; 204 when not set. */
  readonly preflightStatus: number | undefined;
}

/** The same, ready to decide. */
export interface ReadCors extends Omit<CorsSettings, 'allowed'> {
  readonly origins: OriginPolicy;
}

/** How much may wait for a WebSocket client, and how long for one that has stopped reading. */
export interface SendLimits {
  readonly maxSendBufferSize: number;
  readonly stalledBufferSize: number;
  readonly stalledTimeout: number;
}
