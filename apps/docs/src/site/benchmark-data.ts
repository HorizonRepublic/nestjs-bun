/** Median, lowest and highest round. */
export type Spread = readonly [median: number, lowest: number, highest: number];

export type Metric =
  | 'throughput'
  | 'cpuUs'
  | 'ratedP50Us'
  | 'ratedP99Us'
  | 'clientKb'
  | 'memoryAfterMb'
  | 'startMs';

export type NumbersByMetric = Readonly<Partial<Record<Metric, Spread>>>;

export interface ScenarioNumbers {
  readonly name: string;
  readonly group: string;
  readonly about: string;
  readonly load: string;
  readonly targets: Readonly<Record<string, NumbersByMetric>>;
}

export interface Machine {
  readonly cpu: string;
  readonly cores: number;
  readonly memoryMb: number;
  readonly system: string;
  readonly kernel: string;
}

/** What sent the requests. */
export interface Generator {
  readonly name: string;
  readonly version: string;
}

/** The numbers of one run of the suite, as the site keeps them. */
export interface BenchmarkData {
  /** Numbers that only show what the pages look like; the site cannot go online with them. */
  readonly isSample: boolean;
  readonly startedAt: string;
  readonly rounds: number;
  readonly warmupSeconds: number;
  readonly loadSeconds: number;

  /** The machine of the servers. */
  readonly machine: Machine;

  /** The one that sent the requests, or null when both are alike. */
  readonly loadMachine: Machine | null;

  /** The cores each side was bound to, such as "0-1", or null for all. */
  readonly serverCores: string | null;
  readonly loadCores: string | null;
  readonly generators: readonly Generator[];
  readonly commit: string;
  readonly bun: string;
  readonly node: string | null;
  readonly nest: string;

  /** Null where the file of the run does not tell. */
  readonly express: string | null;
  readonly fastify: string | null;
  readonly scenarios: readonly ScenarioNumbers[];
}

export interface Target {
  readonly id: string;
  readonly name: string;

  /** What the server runs on, or what it does without. */
  readonly runtime: string;
}

export type Verdict = 'faster' | 'slower' | 'even';

/** Our adapter and one other in one scenario; the numbers are medians. */
export interface Comparison {
  readonly other: Target;
  readonly scenario: ScenarioNumbers;
  readonly title: string;
  readonly own: number;
  readonly theirs: number;
  readonly ratio: number;
  readonly verdict: Verdict;
}

export interface Row {
  readonly target: Target;
  readonly spread: Spread;
}

export interface ScenarioGroup {
  readonly id: string;
  readonly title: string;
}

/** What the first page says above a chart. */
export interface Claim {
  readonly comparison: Comparison;
  readonly role: string;
}
