import { LatencyHistogram } from '../math/latency-histogram.ts';
import type { WorkerCounts } from '../types/load.ts';

/** Counts what one worker does in one phase. */
export class LoadTally {
  private static readonly microsecondsPerMs = 1000;
  private static readonly microsecondsPerSecond = 1_000_000;
  private static readonly msPerSecond = 1000;

  /** Enough to see what is wrong; thousands of the same help nobody. */
  private static readonly keptProblems = 5;

  private readonly histogram = new LatencyHistogram();
  private readonly problems = new Set<string>();
  private readonly startedAt = performance.now();
  private readonly cpuAtStart = process.cpuUsage();
  private operations = 0;
  private errors = 0;

  /** Counts `operations` that took from `since`, in milliseconds, until now. */
  public succeed(since: number, operations = 1): void {
    this.operations += operations;
    this.histogram.record((performance.now() - since) * LoadTally.microsecondsPerMs);
  }

  /** Counts `lost` operations that one problem has cost. */
  public fail(problem: string, lost = 1): void {
    this.errors += lost;

    if (this.problems.size < LoadTally.keptProblems) this.problems.add(problem);
  }

  /** What was counted from the creation until `endedAt`. */
  public export(endedAt: number = performance.now()): WorkerCounts {
    const { user, system } = process.cpuUsage(this.cpuAtStart);

    return {
      operations: this.operations,
      seconds: (endedAt - this.startedAt) / LoadTally.msPerSecond,
      errors: this.errors,
      problems: [...this.problems],
      histogram: this.histogram.export(),
      cpuSeconds: (user + system) / LoadTally.microsecondsPerSecond,
    };
  }
}
