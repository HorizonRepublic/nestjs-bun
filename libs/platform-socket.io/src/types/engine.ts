import type { ServerOptions, WebSocketData } from '@socket.io/bun-engine';

import type {
  AllowedOrigins,
  BunHttpRequest,
  BunHttpResponse,
  BunCookieOptions,
} from '@nestjs-bun/platform';
import type { OriginPolicy } from '@nestjs-bun/platform/internal';

import type { SocketEngine } from '../adapters/socket-engine.ts';

/** What Bun keeps for each socket. */
export interface SocketData extends WebSocketData {
  readonly engine: SocketEngine;

  /** It has asked whether it may take over from polling. */
  isProbed: boolean;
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
