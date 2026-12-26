import type { Readable, Writable } from 'node:stream';

import type { BunHttpRequest } from '../adapters/bun-http-request.ts';
import type { RequestServer } from './request.ts';

/** The part of Node's `IncomingMessage` that the adapter reads. */
export interface NodeIncoming extends Readable {
  readonly method?: string | undefined;
  readonly url?: string | undefined;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly socket: {
    readonly remoteAddress?: string | undefined;
    readonly remotePort?: number | undefined;
    readonly encrypted?: boolean;
  };
}

/** The part of Node's `ServerResponse` that the adapter writes. */
export interface NodeOutgoing extends Writable {
  statusCode: number;
  setHeader(name: string, value: string | readonly string[]): unknown;

  /** Not on every object that stands for one, as in wrappers for serverless platforms. */
  readonly headersSent?: boolean;
  flushHeaders?(): void;
}

/** What `http.createServer()` takes. */
export type NodeListener = (request: NodeIncoming, response: NodeOutgoing) => void;

/**
 * Answers a request that did not come through Bun.serve; the path is the one the client sent.
 * `prepare` gets the request before anything of the application does.
 */
export type NodeDispatch = (
  request: Request,
  server: RequestServer,
  path: string,
  prepare: (request: BunHttpRequest) => void,
) => Promise<Response>;
