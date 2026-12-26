import type { BunHttpRequest } from '../adapters/bun-http-request.ts';
import type { BunHttpServer } from '../adapters/bun-http-server.ts';
import type { ProxyTrust } from '../adapters/proxy-trust.ts';
import type { TimeLimits } from '../adapters/utils/time-limits.ts';
import type { QueryParser } from './options.ts';
import type { BunServer } from './route.ts';

/**
 * Headers by lower-case name; "set-cookie" is a list, any other one text.
 *
 * @publicApi
 */
export type BunHttpHeaders = ReturnType<Headers['toJSON']>;

/** What the adapter's options decide for every request. */
export interface RequestSettings {
  readonly parseQuery: QueryParser;
  readonly limits: TimeLimits;
  readonly proxies: ProxyTrust;

  /** That of the application; null for a request without one. */
  getServer(): BunHttpServer | null;

  /** Runs the exception filters for an error that nothing else would bring there. */
  reportError(error: unknown, request: BunHttpRequest): void;
}

/**
 * Stands in for the Express application: middleware asks it for "trust proxy".
 *
 * @publicApi
 */
export interface RequestApp {
  get(setting: string): unknown;
}

/** The part of the server a request needs. */
export type RequestServer = Pick<BunServer, 'requestIP' | 'timeout' | 'protocol'> & {
  /** For one that opens the file of an answer only while it reads the body: tells whether it got to the end. */
  readonly whenRead?: Promise<boolean>;

  /** For one that has set the bytes as `body` and still gives them as a stream: a parser may read that. */
  readonly unreadBody?: Uint8Array | undefined;

  /** The URL as another server got it, which decides what exclude() compares, as on Node. */
  readonly frontUrl?: string | undefined;

  /** The path that server has cut from the URL. */
  readonly frontBase?: string | undefined;

  /** The context a request came in, for one that no server of ours has taken. */
  runAsArrived?(act: () => void): void;
};

/**
 * What `request.route` tells, as in Express.
 *
 * @publicApi
 */
export interface RequestRoute {
  readonly path: string;

  /** By their names in lower case. */
  readonly methods: Readonly<Record<string, boolean>>;
}
