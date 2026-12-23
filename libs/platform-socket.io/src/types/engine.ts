import type { ServerOptions, WebSocketData } from '@socket.io/bun-engine';

import type { AllowedOrigins } from '@nestjs-bun/platform';

import type { SocketEngine } from '../adapters/socket-engine.ts';

/** What Bun keeps for each socket. */
export interface SocketData extends WebSocketData {
  readonly engine: SocketEngine;

  /** It has asked whether it may take over from polling. */
  isProbed: boolean;
}

/** The two ways a client reaches the server. */
export type TransportName = 'polling' | 'websocket';

/** The `cors` option, split in who may connect and what browsers are told. */
export interface CorsSettings {
  readonly allowed: AllowedOrigins | undefined;
  readonly headers: ServerOptions['cors'];

  /** What a preflight is answered with; 204 when not set. */
  readonly preflightStatus: number | undefined;
}
