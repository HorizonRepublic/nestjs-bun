import type { ProxyTrust } from '../adapters/proxy-trust.ts';
import type { TimeLimits } from '../adapters/utils/time-limits.ts';
import type { QueryParser } from './options.ts';
import type { BunServer } from './route.ts';

/** Request headers by lower-case name, as `Headers#toJSON()` returns them. */
export type RequestHeaders = ReturnType<Headers['toJSON']>;

/** What the adapter's options decide for every request. */
export interface RequestSettings {
  readonly parseQuery: QueryParser;
  readonly limits: TimeLimits;
  readonly proxies: ProxyTrust;
}

/** Stands in for the Express application: middleware asks it for "trust proxy". */
export interface RequestApp {
  get(setting: string): unknown;
}

/** The part of the server a request needs. */
export type RequestServer = Pick<BunServer, 'requestIP' | 'timeout' | 'protocol'>;

/** What `request.route` tells, as in Express. */
export interface RequestRoute {
  readonly path: string;

  /** By their names in lower case. */
  readonly methods: Readonly<Record<string, boolean>>;
}
