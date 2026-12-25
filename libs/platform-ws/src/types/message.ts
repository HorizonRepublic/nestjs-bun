import type { WsResponse } from '@nestjs/websockets';

/**
 * A message as it came: text, or the bytes of a binary one.
 *
 * @publicApi
 */
export type WsMessage = string | Buffer;

/**
 * What goes to clients; an event is sent as JSON, written once for all of them.
 *
 * @publicApi
 */
export type WsPayload = string | Bun.BufferSource | WsResponse;

/**
 * Reads an event from a message; nothing for one to ignore.
 *
 * @publicApi
 */
export type WsMessageParser = (message: WsMessage) => WsResponse | null | undefined | void;

/**
 * The second argument of `send()`, as of the "ws" package.
 *
 * @publicApi
 */
export interface WsSendOptions {
  /** Whether it goes out as a binary message; by default bytes do and text does not. */
  binary?: boolean;

  /** Only with the adapter's "perMessageDeflate". */
  compress?: boolean;
}

/**
 * Runs once a message has left, or with the error that kept it here.
 *
 * @publicApi
 */
export type WsSendCallback = (error?: Error) => void;

/** What a ping carries, and the pong gives back. */
export type ProbeData = string | Bun.BufferSource;

/** What may follow the data of a ping: "mask" does nothing on a server. */
export type ProbeArguments = readonly (boolean | WsSendCallback | undefined)[];
