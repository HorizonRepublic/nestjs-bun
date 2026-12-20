import type { BunServer, NativeRoutes } from './route.ts';

/** What `BunHttpServer.address()` returns: Bun's socket address, shaped like `net.AddressInfo`. */
export type BunHttpServerAddress = Bun.SocketAddress;

/** The adapter's side of the server: routes compiled at start and the fallback handler. */
export interface BunServeHandlers {
  buildRoutes(): NativeRoutes;
  fetch(request: Request, server: BunServer): Promise<Response>;
}

/** Called once the server listens, or with the error that stopped it. */
export type ListenCallback = (error?: Error) => void;
