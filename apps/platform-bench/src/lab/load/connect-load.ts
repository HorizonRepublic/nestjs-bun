import type { ClientJob, WorkerCounts } from '../types/load.ts';
import { ClientGroup } from './client-group.ts';
import { LoadDriver } from './load-driver.ts';
import { LoadTally } from './load-tally.ts';

/** Clients that connect, get one answer and leave, a fixed number at the same time. */
export class ConnectLoad extends LoadDriver {
  private static readonly event = 'echo';

  private started = 0;

  public constructor(private readonly job: ClientJob) {
    super();
  }

  public async open(): Promise<void> {
    await this.visit(new LoadTally());
  }

  public async run(durationMs: number): Promise<WorkerCounts> {
    const tally = new LoadTally();
    const deadline = performance.now() + durationMs;

    this.started = 0;

    const visitors = Array.from({ length: this.job.clients }, async () =>
      this.visitUntil(deadline, tally),
    );

    const timeoutMs = durationMs + LoadDriver.graceMs;
    const isInTime = await LoadDriver.waitWithin(Promise.all(visitors), timeoutMs);

    if (!isInTime) tally.fail('some clients could not connect or got no answer');

    return tally.export();
  }

  private async visitUntil(deadline: number, tally: LoadTally): Promise<void> {
    while (performance.now() < deadline && this.started < this.job.maxConnections) {
      this.started++;
      // oxlint-disable-next-line no-await-in-loop -- one after the other, as many visitors do this
      await this.visit(tally);
    }
  }

  private async visit(tally: LoadTally): Promise<void> {
    const startedAt = performance.now();

    try {
      const [client] = await ClientGroup.open({ ...this.job, clients: 1 });

      if (client === undefined) return;

      const { promise, resolve } = Promise.withResolvers<string>();
      const expected = client.format(ConnectLoad.event, { text: 'hello' });

      client.listener = resolve;
      client.onLoss = resolve;
      client.send(expected);

      const answer = await promise;

      client.close();

      if (answer === expected) {
        tally.succeed(startedAt);
      } else {
        tally.fail(`a new client got: ${answer}`);
      }
    } catch (error) {
      tally.fail(String(error));
    }
  }
}
