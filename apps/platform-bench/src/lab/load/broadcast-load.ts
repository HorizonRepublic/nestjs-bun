import type { ClientJob, WorkerCounts } from '../types/load.ts';
import { ClientGroup } from './client-group.ts';
import { LoadDriver } from './load-driver.ts';
import { LoadTally } from './load-tally.ts';
import type { MessageClient } from './message-client.ts';

/** One client sends to all; the next message goes out once every client has this one. */
export class BroadcastLoad extends LoadDriver {
  private static readonly event = 'broadcast';

  private clients: MessageClient[] = [];
  private messageCount = 0;

  public constructor(private readonly job: ClientJob) {
    super();
  }

  public async open(): Promise<void> {
    this.clients = await ClientGroup.open(this.job);
  }

  public async run(durationMs: number): Promise<WorkerCounts> {
    const tally = new LoadTally();
    const deadline = performance.now() + durationMs;

    while (performance.now() < deadline) {
      const sentAt = performance.now();
      // oxlint-disable-next-line no-await-in-loop -- one message at a time is the point
      const isInTime = await LoadDriver.waitWithin(this.sendToAll(tally), LoadDriver.graceMs);

      if (!isInTime) {
        tally.fail('a message did not reach every client');
        break;
      }

      tally.succeed(sentAt, this.clients.length);
    }

    return tally.export();
  }

  private async sendToAll(tally: LoadTally): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>();
    const [sender] = this.clients;

    if (sender === undefined) return;

    const data = { count: this.messageCount++, text: 'hello' };
    const expected = sender.format(BroadcastLoad.event, data);
    let missing = this.clients.length;

    const receive = (message: string): void => {
      if (message !== expected) tally.fail('a client got another message than was sent');

      missing--;

      if (missing === 0) resolve();
    };

    for (const client of this.clients) {
      client.listener = receive;

      client.onLoss = (reason): void => {
        tally.fail(reason);
      };
    }

    sender.send(expected);

    return promise;
  }
}
