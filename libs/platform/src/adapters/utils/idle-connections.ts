import type { IdleConnection } from '../../types/idle-connection.ts';
import { TimeLimits } from './time-limits.ts';
import { Time } from './time.ts';

interface WaitingConnection {
  // Weak: one that nothing uses any more has nobody to tell
  readonly reference: WeakRef<IdleConnection>;
  readonly since: number;
}

/**
 * Connections whose answer is out while somebody still waits for their end, as Nest does for what a
 * handler returned after another answer. Bun does not tell when the client leaves them, so they end
 * after a time, or with their server.
 */
export abstract class IdleConnections {
  private static readonly idleMs: number = TimeLimits.longestTakeMs;
  private static readonly checkMs: number = Time.toMs({ seconds: 5 });

  private static waiting: WaitingConnection[] = [];
  private static timer: NodeJS.Timeout | null = null;

  public static add(connection: IdleConnection): void {
    IdleConnections.waiting.push({
      reference: new WeakRef(connection),
      since: performance.now(),
    });

    if (IdleConnections.timer !== null) return;

    // Or the timer would keep what the request has stored
    connection.runOutside(() => {
      IdleConnections.timer = setInterval(() => {
        IdleConnections.check();
      }, IdleConnections.checkMs).unref();
    });
  }

  /** Ends those of a server that has stopped. */
  public static endAll(server: object): void {
    IdleConnections.check(server);
  }

  private static check(stopped?: object): void {
    const oldest = performance.now() - IdleConnections.idleMs;
    const ended: IdleConnection[] = [];

    IdleConnections.waiting = IdleConnections.waiting.filter(({ reference, since }) => {
      const connection = reference.deref();

      if (connection === undefined) return false;

      if (!connection.isAwaited) {
        connection.leaveIdle();

        return false;
      }

      if (since > oldest && (stopped === undefined || connection.server !== stopped)) return true;

      ended.push(connection);

      return false;
    });

    if (IdleConnections.waiting.length === 0) IdleConnections.stop();

    // Last, as listeners may do anything
    for (const connection of ended) connection.endIdle();
  }

  private static stop(): void {
    clearInterval(IdleConnections.timer ?? undefined);
    IdleConnections.timer = null;
  }
}
