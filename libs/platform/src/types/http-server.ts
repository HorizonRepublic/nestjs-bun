import type { BunHttpRequest } from '../adapters/bun-http-request.ts';
import type { TimeLimits } from '../adapters/utils/time-limits.ts';
import type { BunServer, NativeRoutes } from './route.ts';

/** What `BunHttpServer.address()` returns: Bun's socket address, shaped like `net.AddressInfo`. */
export type BunHttpServerAddress = Bun.SocketAddress;

/** Takes over the requests that ask for a WebSocket, such as those of Nest gateways. */
export interface UpgradeHandler {
  /** Settings and callbacks for `Bun.serve`, read when the server starts. */
  readonly websocket: Bun.WebSocketHandler<unknown>;

  /** Whether it serves this path; any other request goes on to the routes. */
  serves(path: string): boolean;

  /** Gives an answer only to a client it refuses: Bun answers the others in `server.upgrade()`. */
  upgrade(
    request: BunHttpRequest,
    webRequest: Request,
    server: BunServer,
    path: string,
  ): Promise<Response | undefined>;
}

/** The adapter's side of the server: routes compiled at start and the fallback handler. */
export interface BunServeHandlers {
  readonly limits: TimeLimits;

  /** Milliseconds close() waits for running requests; 0 drops them at once. */
  readonly shutdownTimeout: number;

  /** The largest body a parser takes, in bytes. */
  readMaxBodySize(): number;
  buildRoutes(): NativeRoutes;
  fetch(request: Request, server: BunServer): Promise<Response | undefined>;
}

/** Called once the server listens; a failure emits "error" instead. */
export type ListenCallback = () => void;
