import type { Subprocess } from 'bun';

import { MissingTasksetError } from '../errors/missing-taskset.error.ts';
import type { ProcessLimits } from '../types/host.ts';

/** The processes that a run has started, so that none outlives it. */
export class ChildProcesses {
  private static readonly termTimeoutMs = 2000;

  private readonly running = new Set<Subprocess>();

  /** Puts `nice` and `taskset` in front of a command; both replace themselves by it. */
  public static limit(command: readonly string[], { cores, nice }: ProcessLimits): string[] {
    if (cores !== null && Bun.which('taskset') === null) throw new MissingTasksetError(cores);

    return [
      ...(nice === null ? [] : ['nice', '-n', String(nice)]),
      ...(cores === null ? [] : ['taskset', '-c', cores]),
      ...command,
    ];
  }

  public track<Child extends Subprocess>(child: Child): Child {
    this.running.add(child);

    void child.exited.finally(() => this.running.delete(child));

    return child;
  }

  /** Ends one process and waits until it is gone. */
  public async stop(child: Subprocess): Promise<void> {
    child.kill('SIGTERM');

    const timer = setTimeout(() => {
      child.kill('SIGKILL');
    }, ChildProcesses.termTimeoutMs);

    await child.exited;
    clearTimeout(timer);
  }

  /** For the end of the program, which cannot wait. */
  public killAll(): void {
    for (const child of this.running) child.kill('SIGKILL');
  }
}
