import type { WorkerCounts } from '../types/load.ts';
import { EchoLoad } from './echo-load.ts';
import { LoadTally } from './load-tally.ts';

/** Clients that say nothing; in the end each has to answer once, or its memory proves nothing. */
export class IdleLoad extends EchoLoad {
  private static readonly askedAtOnce = 100;

  public override async run(durationMs: number): Promise<WorkerCounts> {
    const tally = new LoadTally();

    for (const client of this.clients) {
      client.onLoss = (reason): void => {
        tally.fail(reason);
      };
    }

    await Bun.sleep(durationMs);

    return tally.export();
  }

  public override async finish(): Promise<readonly string[]> {
    const tally = new LoadTally();

    for (let start = 0; start < this.clients.length; start += IdleLoad.askedAtOnce) {
      const batch = this.clients.slice(start, start + IdleLoad.askedAtOnce);
      const answers = Promise.all(batch.map(async (client) => this.talk(client, 0, tally)));

      // oxlint-disable-next-line no-await-in-loop -- a few at a time, as nobody measures this
      const isInTime = await IdleLoad.waitWithin(answers, IdleLoad.graceMs);

      if (!isInTime) tally.fail('a quiet client got no answer in the end');
    }

    return tally.export().problems;
  }
}
