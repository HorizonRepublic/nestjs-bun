import type { WatchedSocket } from '../types/http-server.ts';
import { OuterContext } from './utils/outer-context.ts';

/** How far behind a client was when it was last looked at. */
interface Backlog {
  size: number;

  /** Since when it has not become less; null while it is small. */
  since: number | null;
}

/**
 * Drops WebSocket clients that have stopped reading while much waits for them.
 *
 * Why it looks at what waits, not at "drain": on Linux that event hardly comes while the server
 * goes on sending. Why not a lower limit: a client that reads may get a lot at once too.
 */
export class StalledClients<Socket extends WatchedSocket> {
  // Often enough that a steady client is seen to get ahead of what is sent to it meanwhile
  private static readonly checksPerTimeout = 10;
  private static readonly longestPauseMs = 2 ** 31 - 1;

  private readonly backlogs = new Map<Socket, Backlog>();
  private readonly pause: number;
  private timer: Timer | undefined;
  private lastCheckAt = 0;

  /** Zero milliseconds switch it off. */
  public constructor(
    private readonly bufferSize: number,
    private readonly timeout: number,
    private readonly drop: (socket: Socket) => void,
  ) {
    this.pause = Math.min(timeout / StalledClients.checksPerTimeout, StalledClients.longestPauseMs);
  }

  public add(socket: Socket): void {
    if (this.timeout === 0) return;

    this.backlogs.set(socket, { size: 0, since: null });

    if (this.timer !== undefined) return;

    this.lastCheckAt = performance.now();

    // One for all: a timer for each client would cost more than to look at all of them
    this.timer = OuterContext.run(() =>
      setInterval(() => {
        this.check();
      }, this.pause).unref(),
    );
  }

  public remove(socket: Socket): void {
    this.backlogs.delete(socket);

    if (this.backlogs.size > 0) return;

    clearInterval(this.timer);
    this.timer = undefined;
  }

  private check(): void {
    const now = performance.now();

    const passed = now - this.lastCheckAt;

    // While the process was busy nobody could send, whatever the clients did
    const busyTime = passed > this.pause * 2 ? passed : 0;

    this.lastCheckAt = now;

    for (const [socket, backlog] of this.backlogs) {
      const size = socket.getBufferedAmount();
      const isLess = size < backlog.size;

      backlog.size = size;

      if (size <= this.bufferSize) backlog.since = null;
      else if (backlog.since === null || isLess) backlog.since = now;
      else {
        backlog.since += busyTime;

        if (now - backlog.since >= this.timeout) this.drop(socket);
      }
    }
  }
}
