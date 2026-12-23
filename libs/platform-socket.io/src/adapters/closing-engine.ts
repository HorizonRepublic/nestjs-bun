import { Server as Engine } from '@socket.io/bun-engine';
import type { ServerOptions } from '@socket.io/bun-engine';

/** The engine of `@socket.io/bun-engine` that knows its clients and lets go of them at once. */
export class ClosingEngine extends Engine {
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

  /** As engine.io has it, for metrics. */
  public get clientsCount(): number {
    return this.sockets.size;
  }

  public override close(): void {
    // It would wait for a poll that cannot come any more, and keep the process alive
    for (const socket of this.sockets) Object.assign(socket, { writeBuffer: [] });

    super.close();
  }
}
