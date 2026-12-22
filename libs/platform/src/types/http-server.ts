import type { TimeLimits } from '../adapters/utils/time-limits.ts';
import type { BunServer, NativeRoutes } from './route.ts';

/** What `BunHttpServer.address()` returns: Bun's socket address, shaped like `net.AddressInfo`. */
export type BunHttpServerAddress = Bun.SocketAddress;

/** The adapter's side of the server: routes compiled at start and the fallback handler. */
export interface BunServeHandlers {
  readonly limits: TimeLimits;

  /** Milliseconds close() waits for running requests; 0 drops them at once. */
  readonly shutdownTimeout: number;

  /** The largest body a parser takes, in bytes. */
  readMaxBodySize(): number;
  buildRoutes(): NativeRoutes;
  fetch(request: Request, server: BunServer): Promise<Response>;
}

/** Called once the server listens; a failure emits "error" instead. */
export type ListenCallback = () => void;
