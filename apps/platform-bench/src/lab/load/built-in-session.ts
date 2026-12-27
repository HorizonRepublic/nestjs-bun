import { LatencyHistogram } from '../math/latency-histogram.ts';
import type { LoadJob, LoadOutcome, LoadSession, WorkerCounts } from '../types/load.ts';
import type { SessionPlace } from '../types/session.ts';
import { LoadWorker } from './load-worker.ts';

/** Load by processes of Bun that share the connections and compare every answer. */
export class BuiltInSession implements LoadSession {
  public static readonly generatorName = 'built-in';

  private workers: LoadWorker[] = [];

  public constructor(
    private readonly job: LoadJob,
    private readonly place: SessionPlace,
  ) {}

  /** The parts of a job for up to `threads` workers. */
  public static split(job: LoadJob, threads: number): LoadJob[] {
    // All clients of a broadcast have to be seen by the one that sends
    if (job.kind === 'clients' && job.action === 'broadcast') return [job];

    const total = job.kind === 'http' ? job.connections : job.clients;
    const count = Math.min(threads, total);

    return Array.from({ length: count }, (_, index) => {
      const share = Math.floor(total / count) + (index < total % count ? 1 : 0);

      return job.kind === 'http'
        ? { ...job, connections: share, rate: job.rate === null ? null : job.rate / count }
        : { ...job, clients: share, maxConnections: Math.floor(job.maxConnections / count) };
    });
  }

  public static merge(parts: readonly WorkerCounts[]): LoadOutcome {
    const histogram = new LatencyHistogram();

    for (const part of parts) histogram.add(part.histogram);

    const sum = (read: (part: WorkerCounts) => number): number =>
      parts.reduce((total, part) => total + read(part), 0);

    return {
      operations: sum(({ operations }) => operations),
      seconds: sum(({ seconds }) => seconds) / parts.length,
      errors: sum(({ errors }) => errors),
      problems: [...new Set(parts.flatMap(({ problems }) => problems))],
      latency: histogram.readPercentiles(),
      cpuSeconds: sum(({ cpuSeconds }) => cpuSeconds),
      threads: parts.length,
      receivedBytes: null,
    };
  }

  public async open(): Promise<void> {
    const jobs = BuiltInSession.split(this.job, this.place.threads);

    this.workers = jobs.map(() => new LoadWorker(this.place));

    await Promise.all(jobs.map(async (job, index) => this.workers[index]?.open(job)));
  }

  public async run(durationMs: number): Promise<LoadOutcome> {
    const parts = await Promise.all(this.workers.map(async (worker) => worker.run(durationMs)));

    return BuiltInSession.merge(parts);
  }

  public async finish(): Promise<readonly string[]> {
    const problems = await Promise.all(this.workers.map(async (worker) => worker.finish()));

    return [...new Set(problems.flat())];
  }

  public async close(): Promise<void> {
    await Promise.all(this.workers.map(async (worker) => worker.close()));
  }
}
