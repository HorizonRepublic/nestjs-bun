/**
 * Turns the query string of a URL, without the "?", into `req.query`.
 *
 * @publicApi
 */
export type QueryParser = (query: string) => Record<string, unknown>;

/** How long a silent client may keep a connection; Bun looks for them every few seconds. */
export interface TimeLimitOptions {
  /**
   * Milliseconds a connection may wait between requests, or for its client to take an answer:
   * 10,000 by default, from 1000 to 255,000; 0 for no limit. Behind a load balancer, set it higher than
   * the idle timeout there, or to 0 for one that waits longer than Bun can count. A client that takes a file or a large answer has at least two minutes.
   */
  idleTimeout?: number;

  /**
   * Milliseconds a parsed request body may take, or each part of one that is read as a stream,
   * such as an upload: 60,000 by default, from 1000 to 255,000; 0 for no limit.
   */
  bodyTimeout?: number;
}

/** Decides for one address, and how many proxies lie before it: 0 for the peer of the socket. */
export type ProxyTest = (address: string | undefined, hop: number) => boolean;

/**
 * Proxies that may speak for the client; no number of them, which a client could fake.
 *
 * @publicApi
 */
export type BunTrustProxy =
  | boolean
  | string
  | readonly string[]
  | ((address: string, hop: number) => boolean);

/**
 * A platform whose request and response integrations can rely on here.
 *
 * @publicApi
 */
export type PlatformType = 'bun' | 'node' | 'express';

/**
 * Options of `new BunAdapter(options)`, named after NodeAdapter's.
 *
 * @publicApi
 */
export interface BunAdapterOptions extends TimeLimitOptions {
  /** Replaces the built-in flat parser, for example with `qs.parse` for nested keys. */
  querystringParser?: QueryParser;

  /** Longest route parameter before a 414, 100 by default as on NodeAdapter. */
  maxParamLength?: number;

  /** Deepest request path served, in segments, up to 99; a deeper one gets a 404. 32 by default. */
  maxPathSegments?: number;

  /**
   * Proxies whose `X-Forwarded-*` headers set `req.ip`, `req.ips`, `req.protocol` and
   * `req.hostname`: addresses, subnets or "loopback", comma-separated or in an array, or a function.
   * None by default. `true` trusts everyone, so use it only where clients cannot reach the server
   * and the proxy replaces `X-Forwarded-For` rather than adds to it.
   */
  trustProxy?: BunTrustProxy;

  /**
   * Milliseconds `app.close()` waits for running requests before it drops them, 10,000 by default;
   * `Infinity` waits for all of them, as NodeAdapter does. Together with `idleTimeout: 0` a client
   * then has two minutes for what is left of a large answer once Bun counts none as running.
   * The clients of Socket.IO gateways have the same time to read, at most 30 seconds.
   */
  shutdownTimeout?: number;

  /**
   * What `getType()` tells integrations: "node" by default, as requests and responses follow
   * NodeAdapter and packages such as `@nestjs/apollo` ask for the platforms of Nest by name.
   * "express" is for older ones, "bun" for code that has to tell this adapter apart.
   */
  platformType?: PlatformType;

  /**
   * Whether routes run in the fast way, true by default. It needs a version of Nest this package
   * knows, and is left out otherwise. Turn it off to find out whether it is behind a problem.
   */
  fastRoutes?: boolean;
}
