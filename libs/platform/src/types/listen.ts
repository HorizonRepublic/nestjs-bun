/**
 * What `app.listen()` takes in one object, as `net.Server` does.
 *
 * @publicApi
 */
export interface BunListenOptions {
  /** Any free one with 0, or without a port. */
  readonly port?: number | string;
  readonly host?: string;

  /** A Unix socket; counts without a port only, as on Node. */
  readonly path?: string;

  /** Lets several processes listen on one port, which the system spreads clients over. */
  readonly reusePort?: boolean;
  readonly ipv6Only?: boolean;

  /** Taken as Node takes it, but Bun has no setting for it. */
  readonly backlog?: number;
}

/** A port, on one address or on all of them. */
export interface PortTarget {
  readonly port: number;
  readonly hostname?: string;
  readonly reusePort?: boolean;
  readonly ipv6Only?: boolean;
}

/** Where `Bun.serve` listens. */
export type ListenTarget = PortTarget | { readonly unix: string };
