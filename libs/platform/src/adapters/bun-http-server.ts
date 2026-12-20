import { EventEmitter } from 'node:events';

import { ServerAlreadyListeningError } from '../errors/server-already-listening.error.ts';
import type {
  BunHttpServerAddress,
  BunServeHandlers,
  ListenCallback,
} from '../types/http-server.ts';
import type { BunServer } from '../types/route.ts';

/**
 * What `app.getHttpServer()` returns: starts and stops `Bun.serve` with the
 * `net.Server` calls that Nest and supertest make.
 */
export class BunHttpServer extends EventEmitter {
  private server: BunServer | null = null;

  public constructor(private readonly handlers: BunServeHandlers) {
    super();
  }

  public get listening(): boolean {
    return this.server !== null;
  }

  public listen(
    port: number | string,
    hostnameOrCallback?: string | ListenCallback,
    callback?: ListenCallback,
  ): this {
    if (this.server !== null) {
      queueMicrotask(() => this.emit('error', new ServerAlreadyListeningError()));

      return this;
    }

    const hostname = typeof hostnameOrCallback === 'string' ? hostnameOrCallback : undefined;
    const onListening = typeof hostnameOrCallback === 'function' ? hostnameOrCallback : callback;

    try {
      this.server = this.serve(Number(port), hostname);
    } catch (error) {
      // net.Server reports bind errors asynchronously; Nest's listen() waits for that
      queueMicrotask(() => this.emit('error', error));

      return this;
    }

    queueMicrotask(() => {
      this.emit('listening');
      onListening?.();
    });

    return this;
  }

  public address(): BunHttpServerAddress | null {
    const server = this.server;

    if (server?.port === undefined || server.hostname === undefined) return null;

    const family = server.hostname.includes(':') ? 'IPv6' : 'IPv4';

    return { address: server.hostname, family, port: server.port };
  }

  /** Stops the server and closes open connections. */
  public close(callback?: (error?: Error) => void): this {
    const server = this.server;

    this.server = null;

    if (server === null) {
      queueMicrotask(() => {
        callback?.();
      });

      return this;
    }

    void this.stop(server, callback);

    return this;
  }

  private serve(port: number, hostname: string | undefined): BunServer {
    const handlers = this.handlers;

    return Bun.serve({
      port,
      ...(hostname === undefined ? {} : { hostname }),
      development: false,
      routes: handlers.buildRoutes(),
      fetch: (request, server) => handlers.fetch(request, server),

      // Errors outside Nest's exception layer: no stack trace leaves the server
      error: () => new Response(null, { status: 500 }),
    });
  }

  private async stop(
    server: BunServer,
    callback: ((error?: Error) => void) | undefined,
  ): Promise<void> {
    await server.stop(true);
    this.emit('close');
    callback?.();
  }
}
