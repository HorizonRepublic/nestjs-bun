import type { WsResponse } from '@nestjs/websockets';

/** A message as it came: text, or the bytes of a binary one. */
export type WsMessage = string | Buffer;

/** What goes to clients; an event is sent as JSON, written once for all of them. */
export type WsPayload = string | Bun.BufferSource | WsResponse;

/** Reads an event from a message; nothing for one to ignore. */
export type WsMessageParser = (message: WsMessage) => WsResponse | null | undefined | void;

/** The second argument of `send()`, as of the "ws" package. */
export interface SendOptions {
  /** Whether it goes out as a binary message; by default bytes do and text does not. */
  binary?: boolean;

  /** Only with the adapter's "perMessageDeflate". */
  compress?: boolean;
}

export type SendCallback = (error?: Error) => void;
