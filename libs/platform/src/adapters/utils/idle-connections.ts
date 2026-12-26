import type { IdleConnection } from '../../types/idle-connection.ts';
import { TimeLimits } from './time-limits.ts';
import { Time } from './time.ts';

interface WaitingConnection {
  readonly reference: WeakRef<IdleConnection>;

  // Or its listeners could be collected before they were told
  readonly held: IdleConnection | null;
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

  // Under load, when some library listens on every request, the others must not fill the memory
  private static readonly mostHeld = 200;

  private static waiting: WaitingConnection[] = [];
  private static timer: NodeJS.Timeout | null = null;

  public static add(connection: IdleConnection): void {
    if (connection.hasServerStopped) {
      IdleConnections.end(connection);

      return;
    }

    IdleConnections.waiting.push({
      reference: new WeakRef(connection),
      held: IdleConnections.waiting.length < IdleConnections.mostHeld ? connection : null,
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

  /** Ends those that waited long enough, and all of a server that has stopped. */
  public static check(): void {
    const oldest = performance.now() - IdleConnections.idleMs;
    const ended: IdleConnection[] = [];

    IdleConnections.waiting = IdleConnections.waiting.filter(({ reference, since }) => {
      const connection = reference.deref();

      if (connection === undefined) return false;

      if (!connection.isAwaited) {
        connection.leaveIdle();

        return false;
      }

      if (since > oldest && !connection.hasServerStopped) return true;

      ended.push(connection);

      return false;
    });

    if (IdleConnections.waiting.length === 0) IdleConnections.stop();

    for (const connection of ended) IdleConnections.end(connection);
  }

  // Each by itself: a listener that throws must not keep the others from theirs
  private static end(connection: IdleConnection): void {
    process.nextTick(() => {
      connection.endIdle();
    });
  }

  private static stop(): void {
    clearInterval(IdleConnections.timer ?? undefined);
    IdleConnections.timer = null;
  }
}
