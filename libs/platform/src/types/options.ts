/** Turns the query string of a URL, without the "?", into `req.query`. */
export type QueryParser = (query: string) => Record<string, unknown>;

/** Options of `new BunAdapter(options)`, named after NodeAdapter's. */
export interface BunAdapterOptions {
  /** Replaces the built-in flat parser, for example with `qs.parse` for nested keys. */
  querystringParser?: QueryParser;

  /** Longest route parameter before a 414, 100 by default as on NodeAdapter. */
  maxParamLength?: number;

  /** Deepest request path served, in segments, up to 99; a deeper one gets a 404. 32 by default. */
  maxPathSegments?: number;

  /**
   * Milliseconds `app.close()` waits for running requests before it drops them, 10,000 by default;
   * `Infinity` waits for all of them, as NodeAdapter does.
   */
  shutdownTimeout?: number;
}
