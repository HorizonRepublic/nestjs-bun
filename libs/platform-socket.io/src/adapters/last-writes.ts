import { Time } from '@nestjs-bun/platform/internal';

import type { LeavingSocket } from '../types/engine.ts';

/** A connection that ends once its client has read everything. */
interface Leaving {
  deadline: number;

  /** What the client has to answer; null until the system has taken all. */
  probe: string | null;
  isRead: boolean;
}

/**
 * Ends the connections of clients once they have what was sent to them.
 *
 * Why: the engine closes at once. Closing the server then cuts what Bun and the system still hold,
 * and only the pong of a client tells that it has read all before the ping.
 */
export class LastWrites {
  private static readonly open = 1;

  // As the "ws" package gives a client for its goodbye
  private static readonly defaultLongestMs: number = Time.toMs({ seconds: 30 });

  // Bun has no event for it that comes on every system
  private static readonly checkMs = 10;

  private readonly sockets = new Map<LeavingSocket, Leaving>();
  private deadline: number | null = null;
  private over: PromiseWithResolvers<void> | null = null;

  public constructor(private readonly longestMs: number = LastWrites.defaultLongestMs) {}

  /** Whether anybody still reads. */
  public get isBusy(): boolean {
    return this.sockets.size > 0;
  }

  /** Settles once all have left. */
  public get isOver(): Promise<void> {
    return this.over?.promise ?? Promise.resolve();
  }

  /** The server closes, so from here on every client is asked, until the earliest deadline. */
  public hurry(deadline: number): void {
    this.deadline = Math.min(this.deadline ?? deadline, deadline);

    for (const leaving of this.sockets.values()) {
      leaving.deadline = Math.min(leaving.deadline, this.deadline);
    }
  }

  /** Closes a connection, at once when nothing waits and the server stays. */
  public leave(socket: LeavingSocket): void {
    if (this.sockets.has(socket)) return;

    if (this.deadline === null && socket.getBufferedAmount() === 0) {
      socket.close();

      return;
    }

    const longest = performance.now() + this.longestMs;

    this.sockets.set(socket, {
      deadline: Math.min(longest, this.deadline ?? longest),
      probe: null,
      isRead: false,
    });

    if (this.over !== null) return;

    this.over = Promise.withResolvers();
    this.check();
  }

  public hearPong(socket: LeavingSocket, payload: Buffer): void {
    const leaving = this.sockets.get(socket);

    if (leaving !== undefined) leaving.isRead ||= payload.toString() === leaving.probe;
  }

  private check(): void {
    for (const [socket, leaving] of this.sockets) {
      if (!LastWrites.isDone(socket, leaving)) continue;

      this.sockets.delete(socket);
      socket.close();
    }

    if (this.sockets.size > 0) {
      setTimeout(() => {
        this.check();
      }, LastWrites.checkMs);

      return;
    }

    this.over?.resolve();
    this.over = null;
  }

  private static isDone(socket: LeavingSocket, leaving: Leaving): boolean {
    const isGone = socket.readyState !== LastWrites.open;

    if (isGone || leaving.isRead || performance.now() >= leaving.deadline) return true;

    if (leaving.probe === null && socket.getBufferedAmount() === 0) {
      leaving.probe = Bun.randomUUIDv7();
      socket.ping(leaving.probe);
    }

    return false;
  }
}
