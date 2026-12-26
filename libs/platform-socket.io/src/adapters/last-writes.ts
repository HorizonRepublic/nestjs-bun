import type { ClosingTransport } from '../types/engine.ts';

type OpenSocket = NonNullable<ClosingTransport['socket']>;

/**
 * Keeps the connections of a server that closes until its clients have what was sent to them.
 *
 * Why: the engine closes at once, and closing the server then cuts what Bun still holds.
 */
export class LastWrites {
  private static readonly open = 1;

  // Bun has no event for it that comes on every system
  private static readonly checkMs = 10;

  private readonly sockets = new Set<OpenSocket>();

  /** Settles once all are closed. */
  public isOver: Promise<void> = Promise.resolve();

  /** In milliseconds: as long as the HTTP server waits for its answers. */
  public constructor(private readonly longestMs: number) {}

  /** Takes over the closing of a WebSocket for which something waits. */
  public hold(transport: ClosingTransport): void {
    const { socket } = transport;

    if (socket === undefined || !LastWrites.isWaiting(socket)) return;

    transport.doClose = (): void => {
      this.sockets.add(socket);
    };
  }

  private static isWaiting(socket: OpenSocket): boolean {
    return socket.readyState === LastWrites.open && socket.getBufferedAmount() > 0;
  }

  /** Closes each once all of it is out, and the rest when the time is over. */
  public begin(): void {
    this.isOver = this.closeAll();
  }

  private async closeAll(): Promise<void> {
    const deadline = performance.now() + this.longestMs;

    while (this.sockets.size > 0) {
      const isLate = performance.now() > deadline;

      for (const socket of this.sockets) {
        if (!isLate && LastWrites.isWaiting(socket)) continue;

        this.sockets.delete(socket);
        socket.close();
      }

      // oxlint-disable-next-line no-await-in-loop -- looks again after a pause
      if (this.sockets.size > 0) await Bun.sleep(LastWrites.checkMs);
    }
  }
}
