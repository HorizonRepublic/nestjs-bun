import type { Subprocess } from 'bun';

import { LoadFailedError } from '../errors/load-failed.error.ts';
import { ChildProcesses } from '../process/child-processes.ts';
import type { LoadJob, WorkerCounts, WorkerOrder, WorkerReply } from '../types/load.ts';
import type { SessionPlace } from '../types/session.ts';

/** One process of the built-in generator, asked one thing at a time. */
export class LoadWorker {
  private static readonly entry = `${import.meta.dir}/worker-main.ts`;

  /** Above the 256 requests at once that `fetch` allows, for clients of events. */
  private static readonly maxFetches = '65336';

  /** Long enough for 10,000 clients on a slow machine. */
  private static readonly patienceMs = 120_000;

  private readonly child: Subprocess;
  private readonly ready = Promise.withResolvers<WorkerReply>();
  private answer = this.ready;

  /** `patienceMs` is how long a reply may take beyond the time of the load. */
  public constructor(
    private readonly place: SessionPlace,
    private readonly patienceMs: number = LoadWorker.patienceMs,
  ) {
    const command = ChildProcesses.limit([process.execPath, LoadWorker.entry], place.limits);

    this.child = place.children.track(
      Bun.spawn(command, {
        env: {
          ...process.env,
          NODE_ENV: 'production',
          BUN_CONFIG_MAX_HTTP_REQUESTS: LoadWorker.maxFetches,
        },
        stdout: 'inherit',
        stderr: 'inherit',
        serialization: 'advanced',
        ipc: (reply: WorkerReply) => {
          this.answer.resolve(reply);
        },
        onExit: (_child, code) => {
          this.answer.resolve({ type: 'failed', reason: `it ended with the code ${code}` });
        },
      }),
    );
  }

  public async open(job: LoadJob): Promise<void> {
    const first = await this.ready.promise;

    if (first.type === 'failed') throw new LoadFailedError(LoadWorker.name, first.reason);

    await this.ask({ type: 'open', job });
  }

  public async run(durationMs: number): Promise<WorkerCounts> {
    const reply = await this.ask({ type: 'run', durationMs }, durationMs);

    if (reply.type !== 'counts') throw new LoadFailedError(LoadWorker.name, reply.type);

    return reply.counts;
  }

  public async finish(): Promise<readonly string[]> {
    const reply = await this.ask({ type: 'finish' });

    return reply.type === 'finished' ? reply.problems : [];
  }

  public async close(): Promise<void> {
    await this.place.children.stop(this.child);
  }

  private async ask(order: WorkerOrder, loadMs = 0): Promise<WorkerReply> {
    const answer = Promise.withResolvers<WorkerReply>();

    // A server that never finishes a handshake would hold the whole run
    const timer = setTimeout(answer.resolve, loadMs + this.patienceMs, {
      type: 'failed',
      reason: `no reply to "${order.type}" in time`,
    });

    this.answer = answer;

    try {
      this.child.send(order);

      const reply = await answer.promise;

      if (reply.type === 'failed') throw new LoadFailedError(LoadWorker.name, reply.reason);

      return reply;
    } finally {
      clearTimeout(timer);
    }
  }
}
