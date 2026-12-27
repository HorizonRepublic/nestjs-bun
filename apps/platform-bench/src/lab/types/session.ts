import type { ChildProcesses } from '../process/child-processes.ts';
import type { ProcessLimits } from './host.ts';

/** What a session of a generator needs besides its job. */
export interface SessionPlace {
  readonly children: ChildProcesses;
  readonly limits: ProcessLimits;
  readonly threads: number;
}
