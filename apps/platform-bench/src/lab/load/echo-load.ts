import type { ClientJob, WorkerCounts } from '../types/load.ts';
import { ClientGroup } from './client-group.ts';
import { LoadDriver } from './load-driver.ts';
import { LoadTally } from './load-tally.ts';
import type { MessageClient } from './message-client.ts';

/** Each client sends a message, waits for its answer and sends the next one. */
export class EchoLoad extends LoadDriver {
  private static readonly event = 'echo';

  protected clients: MessageClient[] = [];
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
    const work = this.clients.map(async (client) => this.talk(client, deadline, tally));
    const timeoutMs = durationMs + LoadDriver.graceMs;
    const isInTime = await LoadDriver.waitWithin(Promise.all(work), timeoutMs);

    if (!isInTime) tally.fail('some clients got no answer');

    return tally.export(deadline);
  }

  /** Talks until `deadline`, at least once. */
  protected async talk(client: MessageClient, deadline: number, tally: LoadTally): Promise<void> {
    // Its close event has passed, so nothing would end the wait
    if (client.lossReason !== null) {
      tally.fail(client.lossReason);

      return;
    }

    const { promise, resolve } = Promise.withResolvers<void>();
    let expected = '';
    let sentAt = 0;

    const sendNext = (): void => {
      expected = client.format(EchoLoad.event, { count: this.messageCount++, text: 'hello' });
      sentAt = performance.now();
      client.send(expected);
    };

    client.listener = (message): void => {
      if (message !== expected) tally.fail('an answer was not the message that was sent');

      const isOver = performance.now() >= deadline;

      if (message === expected && !isOver) tally.succeed(sentAt);

      if (isOver) {
        resolve();
      } else {
        sendNext();
      }
    };

    client.onLoss = (reason): void => {
      tally.fail(reason);
      resolve();
    };

    sendNext();

    return promise;
  }
}
