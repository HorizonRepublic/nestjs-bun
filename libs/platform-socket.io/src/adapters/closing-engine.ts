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
    super.close();

    // The rest waits for a poll that cannot come any more, and would keep the process alive
    // oxlint-disable-next-line typescript/unbound-method -- applied to the socket, whose own is protected
    for (const socket of this.sockets) Reflect.apply(super.emit, socket, ['drain']);
  }
}
