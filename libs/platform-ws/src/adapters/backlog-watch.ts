import { AsyncLocalStorage } from 'node:async_hooks';

import type { Outbox } from './outbox.ts';

/**
 * Looks now and then at clients that somebody waits for to read.
 *
 * Why: Bun hardly tells of it while more is sent, on Linux most of all, and `broadcast()` does not
 * pass the outbox of each client. What it adds between two looks hides as much of what was read,
 * which makes the end of the waiting late, never early.
 */
export class BacklogWatch {
  private static readonly pauseMs = 100;

  private readonly outboxes = new Set<Outbox>();
  private timer: Timer | undefined;

  // Or all would run in the context of the handler that has started the timer
  private readonly runOutside: ReturnType<typeof AsyncLocalStorage.snapshot> =
    AsyncLocalStorage.snapshot();

  /** Until its `check()` tells that nobody waits any more. */
  public add(outbox: Outbox): void {
    this.outboxes.add(outbox);

    // One for all, and none while every client keeps up
    this.timer ??= setInterval(() => {
      this.runOutside(() => {
        this.check();
      });
    }, BacklogWatch.pauseMs).unref();
  }

  private check(): void {
    for (const outbox of this.outboxes) {
      if (!outbox.check()) this.outboxes.delete(outbox);
    }

    if (this.outboxes.size > 0) return;

    clearInterval(this.timer);
    this.timer = undefined;
  }
}
