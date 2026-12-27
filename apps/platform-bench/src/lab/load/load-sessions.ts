import { MissingWrkError } from '../errors/missing-wrk.error.ts';
import type { ClientJob, HttpJob, LoadSession } from '../types/load.ts';
import type { GeneratorChoice } from '../types/options.ts';
import type { GeneratorInfo } from '../types/result.ts';
import type { LabRequest } from '../types/scenario.ts';
import type { SessionPlace } from '../types/session.ts';
import { BuiltInSession } from './built-in-session.ts';
import { WrkSession } from './wrk-session.ts';

/** Gives each load to the generator that fits it. */
export class LoadSessions {
  private static readonly builtIn: GeneratorInfo = {
    name: BuiltInSession.generatorName,
    version: `Bun ${Bun.version}`,
  };

  private constructor(
    private readonly place: SessionPlace,

    /** For requests at full speed; the rest is always built in. */
    public readonly fullLoadGenerator: GeneratorInfo,
  ) {}

  public static async create(choice: GeneratorChoice, place: SessionPlace): Promise<LoadSessions> {
    const version = choice === 'built-in' ? null : await WrkSession.findVersion();

    if (choice === 'wrk' && version === null) throw new MissingWrkError();

    return new LoadSessions(
      place,
      version === null ? LoadSessions.builtIn : { name: 'wrk', version },
    );
  }

  public get clientGenerator(): GeneratorInfo {
    return LoadSessions.builtIn;
  }

  public openFullLoad(request: LabRequest, job: HttpJob): LoadSession {
    return this.fullLoadGenerator === LoadSessions.builtIn
      ? new BuiltInSession(job, this.place)
      : new WrkSession(request, job, this.place);
  }

  /**
   * One worker: it sends at exact moments only while it never sleeps. Not more connections than
   * requests in a second, or some would rest so long that the server closes them.
   */
  public openRated(job: HttpJob, rate: number): LoadSession {
    const connections = Math.min(job.connections, rate);

    return new BuiltInSession(
      { ...job, pipelining: 1, connections, rate },
      { ...this.place, threads: 1 },
    );
  }

  public openClients(job: ClientJob): LoadSession {
    return new BuiltInSession(job, this.place);
  }
}
