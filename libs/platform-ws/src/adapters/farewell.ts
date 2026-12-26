import { Logger } from '@nestjs/common';

import { BunWsClient } from './bun-ws-client.ts';

/** Lets the clients of a server that closes get what they wait for, and closes each after that. */
export class Farewell {
  // Bun has no event for it, and handlers may start others until the last one ends
  private static readonly checkMs = 10;
  private static readonly longestWayMs = 250;

  private readonly logger = new Logger(Farewell.name);
  private readonly deadline: number;

  // When the last goodbye has reached its client: closing the server before that may lose it
  private arrivesAt = 0;

  public constructor(
    private readonly clients: ReadonlySet<BunWsClient>,
    private readonly gracePeriod: number,
  ) {
    this.deadline = performance.now() + gracePeriod;
  }

  public async run(): Promise<void> {
    for (const { queue } of this.clients) queue.stop();

    while (performance.now() < this.deadline && this.dismissDone()) {
      // oxlint-disable-next-line no-await-in-loop -- looks again after a pause
      await Bun.sleep(Farewell.checkMs);
    }

    if (this.clients.size > 0) {
      this.logger.warn(
        `${this.clients.size} clients were closed before they were done, as "gracePeriod" (${this.gracePeriod} ms) is over.`,
      );
    }

    await Bun.sleep(Math.max(0, Math.min(this.arrivesAt, this.deadline) - performance.now()));
  }

  // Each as soon as it can go: what it sends is not handled any more, but another instance would
  private dismissDone(): boolean {
    let isBusy = false;

    for (const client of this.clients) {
      if (Farewell.isDone(client)) this.dismiss(client);
      else isBusy = true;
    }

    return isBusy;
  }

  private static isDone(client: BunWsClient): boolean {
    const { queue } = client;

    // Its answer to a ping has to be read, but the application wants none of its messages
    if (queue.isOnHold && queue.isIdle) {
      client.removeAllListeners(BunWsClient.events.message);
      client.resume();
    }

    return queue.checkDone();
  }

  private dismiss(client: BunWsClient): void {
    const wayMs = Math.min(client.queue.answerMs, Farewell.longestWayMs);

    client.dismiss();
    this.arrivesAt = Math.max(this.arrivesAt, performance.now() + wayMs);
  }
}
