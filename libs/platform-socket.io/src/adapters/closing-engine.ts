import { Server as Engine } from '@socket.io/bun-engine';
import type { ServerOptions } from '@socket.io/bun-engine';

import type { BunHttpRequest } from '@nestjs-bun/platform';

import type { EngineHandler } from '../types/engine.ts';
import { EngineMiddleware } from './engine-middleware.ts';

/** The engine of `@socket.io/bun-engine` that knows its clients and lets go of them at once. */
export class ClosingEngine extends Engine {
  /** @internal */
  public readonly middleware: EngineMiddleware = new EngineMiddleware();

  private readonly sockets = new Set<object>();

  public constructor(options: Partial<ServerOptions>) {
    super(options);

    this.on('connection', (socket): void => {
      this.sockets.add(socket);

      socket.once('close', () => {
        this.sockets.delete(socket);
      });
    });
  }

  /**
   * Runs Express middleware for every request of a client, before `allowRequest`.
   *
   * @example
   * afterInit(server: Server) {
   *   server.engine.use(session({ secret, resave: false, saveUninitialized: false }));
   * }
   */
  public use(handler: EngineHandler): void {
    this.middleware.add(handler);
  }

  /**
   * Lets listeners of "initial_headers" and "headers" change the headers of an answer, as engine.io does.
   *
   * @internal
   */
  public announceHeaders(headers: Headers, request: BunHttpRequest, isInitial: boolean): void {
    for (const event of isInitial ? ['initial_headers', 'headers'] : ['headers']) {
      // oxlint-disable-next-line typescript/unbound-method -- the types know no such event
      const listeners: unknown[] = Reflect.apply(super.listeners, this, [event]);

      if (listeners.length === 0) continue;

      const all: Record<string, string | readonly string[]> = { ...headers.toJSON() };
      const before = Object.keys(all);

      // oxlint-disable-next-line typescript/unbound-method -- the types know no such event
      Reflect.apply(super.emit, this, [event, all, request]);

      for (const name of before) headers.delete(name);

      for (const [name, value] of Object.entries(all)) {
        headers.delete(name);
        for (const one of [value].flat()) headers.append(name, one);
      }
    }
  }

  /** As engine.io has it, for metrics. */
  public get clientsCount(): number {
    return this.sockets.size;
  }

  public override close(): void {
    super.close();

    // The rest waits for a poll that cannot come any more, and would keep the process alive
    // oxlint-disable-next-line typescript/unbound-method -- applied to the socket, whose own is protected
    for (const socket of this.sockets) Reflect.apply(super.emit, socket, ['drain']);
  }
}
