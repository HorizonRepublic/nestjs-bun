import type { ProcessLimits } from './host.ts';

export type GeneratorChoice = 'auto' | 'wrk' | 'built-in';

/** What decides about the numbers of a run; it goes into the file and rules a resumed run. */
export interface LabOptions {
  readonly isQuick: boolean;
  readonly scenarios: readonly string[];
  readonly targets: readonly string[];
  readonly rounds: number;
  readonly seed: number;
  readonly warmupMs: number;
  readonly durationMs: number;
  readonly settleMs: number;
  readonly generator: GeneratorChoice;
  readonly loadThreads: number;

  /** Instead of those of the scenarios. */
  readonly connections: number | null;
  readonly rate: number | null;
  readonly maxClients: number | null;
  readonly serverLimits: ProcessLimits;
  readonly loadLimits: ProcessLimits;

  /** Free memory below which no measurement starts. */
  readonly minFreeMemoryMb: number;
}

/** Where a run gets its server from and puts its numbers; no part of what is measured. */
export interface RunPlace {
  readonly outputPath: string;
  readonly resumes: boolean;
  readonly agentUrl: string | null;
  readonly maxMinutes: number;
}

/** What `run`, `quick` and `plan` are asked for. */
export interface RunArguments {
  readonly options: LabOptions;
  readonly place: RunPlace;
}
