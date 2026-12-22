import type { BunServer, NativeRoutes } from './route.ts';

/** What `BunHttpServer.address()` returns: Bun's socket address, shaped like `net.AddressInfo`. */
export type BunHttpServerAddress = Bun.SocketAddress;

/** The adapter's side of the server: routes compiled at start and the fallback handler. */
export interface BunServeHandlers {
  /** Whether close() drops the requests still running, as Nest's option of this name asks. */
  readonly forceCloseConnections: boolean;
  buildRoutes(): NativeRoutes;
  fetch(request: Request, server: BunServer): Promise<Response>;
}

/** Called once the server listens; a failure emits "error" instead. */
export type ListenCallback = () => void;
