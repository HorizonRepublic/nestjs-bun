import type { ClientJob, LoadJob } from '../types/load.ts';
import type { ClientAction } from '../types/scenario.ts';
import { BroadcastLoad } from './broadcast-load.ts';
import { ConnectLoad } from './connect-load.ts';
import { EchoLoad } from './echo-load.ts';
import { EventsLoad } from './events-load.ts';
import { HttpLoad } from './http-load.ts';
import { IdleLoad } from './idle-load.ts';
import type { LoadDriver } from './load-driver.ts';

/** Picks the load for a job. */
export abstract class LoadDrivers {
  private static readonly byAction: Readonly<
    Record<ClientAction, new (job: ClientJob) => LoadDriver>
  > = {
    echo: EchoLoad,
    broadcast: BroadcastLoad,
    connect: ConnectLoad,
    idle: IdleLoad,
  };

  public static create(job: LoadJob): LoadDriver {
    if (job.kind === 'http') return new HttpLoad(job);

    if (job.protocol === 'events') return new EventsLoad(job);

    return new LoadDrivers.byAction[job.action](job);
  }
}
