import type { WatchedSocket } from '../types/http-server.ts';

/**
 * Drops WebSocket clients that have stopped reading while much waits for them.
 *
 * Why not a lower limit for what may wait: a client that reads may get a lot at once too.
 */
export class StalledClients<Socket extends WatchedSocket> {
  private static readonly checksPerTimeout = 4;
  private static readonly longestPauseMs = 2 ** 31 - 1;
  private static readonly notBehind = 0;

  // Since when each has been too far behind without reading
  private readonly behindSince = new Map<Socket, number>();
  private timer: Timer | undefined;

  /** Zero milliseconds switch it off. */
  public constructor(
    private readonly bufferSize: number,
    private readonly timeout: number,
    private readonly drop: (socket: Socket) => void,
  ) {}

  public add(socket: Socket): void {
    if (this.timeout === 0) return;

    this.behindSince.set(socket, StalledClients.notBehind);

    // One for all: a timer for each client would cost more than to look at all of them
    this.timer ??= setInterval(
      () => {
        this.check();
      },
      Math.min(this.timeout / StalledClients.checksPerTimeout, StalledClients.longestPauseMs),
    ).unref();
  }

  public remove(socket: Socket): void {
    this.behindSince.delete(socket);

    if (this.behindSince.size > 0) return;

    clearInterval(this.timer);
    this.timer = undefined;
  }

  /** The client has read a part of what waits for it. */
  public noteRead(socket: Socket): void {
    const since = this.behindSince.get(socket) ?? StalledClients.notBehind;

    if (since !== StalledClients.notBehind) this.behindSince.set(socket, performance.now());
  }

  private check(): void {
    const now = performance.now();

    for (const [socket, since] of this.behindSince) {
      if (socket.getBufferedAmount() <= this.bufferSize) {
        if (since !== StalledClients.notBehind) {
          this.behindSince.set(socket, StalledClients.notBehind);
        }
      } else if (since === StalledClients.notBehind) {
        this.behindSince.set(socket, now);
      } else if (now - since >= this.timeout) {
        this.drop(socket);
      }
    }
  }
}
