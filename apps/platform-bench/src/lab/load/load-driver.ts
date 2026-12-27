import type { WorkerCounts } from '../types/load.ts';

/** One kind of load inside a worker. */
export abstract class LoadDriver {
  /** How long answers may take after the end of a phase before they count as lost. */
  protected static readonly graceMs = 5000;

  public abstract open(): Promise<void>;
  public abstract run(durationMs: number): Promise<WorkerCounts>;

  /** Problems that show only after the load. */
  public async finish(): Promise<readonly string[]> {
    return Promise.resolve([]);
  }

  /** Waits for `work`, but not for ever: a lost answer never comes. */
  protected static async waitWithin(work: Promise<unknown>, timeoutMs: number): Promise<boolean> {
    const { promise: timeout, resolve } = Promise.withResolvers<boolean>();
    const timer = setTimeout(resolve, timeoutMs, false);
    const isInTime = await Promise.race([work.then(() => true), timeout]);

    clearTimeout(timer);

    return isInTime;
  }
}
