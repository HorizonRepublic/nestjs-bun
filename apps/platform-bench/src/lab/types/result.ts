import type { LabOptions } from './options.ts';

/** The numbers of one measurement by the names of `Metrics`. */
export type MetricValues = Readonly<Record<string, number>>;

/** What a generator is and which version of it ran. */
export interface GeneratorInfo {
  readonly name: string;
  readonly version: string;
}

/** What else the machine did during a round. */
export interface RoundNoise {
  /** CPU time that the hypervisor gave to others; null where the system does not tell. */
  readonly stealPercent: number | null;

  /** CPU time of all other processes, out of all cores. */
  readonly foreignPercent: number;

  /** CPU time of the generator, out of the threads it may use. */
  readonly generatorPercent: number;
  readonly loadAverage: number;
}

/** One target in one scenario in one round. */
export interface Measurement {
  readonly scenario: string;
  readonly target: string;
  readonly round: number;

  /** Place among the targets of the round, from 1. */
  readonly position: number;
  readonly startedAt: string;
  readonly tookMs: number;
  readonly generator: GeneratorInfo;
  readonly values: MetricValues;
  readonly noise: RoundNoise;

  /** Any of these makes the numbers invalid, and no median uses them. */
  readonly problems: readonly string[];

  /** Reasons to doubt the numbers, which count all the same. */
  readonly warnings: readonly string[];
}

/** The hardware and the system of one side. */
export interface MachineReport {
  readonly system: string;
  readonly kernel: string;
  readonly architecture: string;
  readonly cpu: string;
  readonly logicalCores: number;
  readonly memoryMb: number;
  readonly governor: string;
  readonly virtualisation: string;
  readonly cpuLimit: string;
  readonly memoryLimit: string;
  readonly openFilesLimit: string;
}

/** The software of one side. */
export interface SoftwareReport {
  readonly commit: string;
  readonly hasLocalChanges: boolean;

  /** A hash of them, empty without any; missing in files of the first version. */
  readonly changes?: string;
  readonly bun: string;
  readonly node: string | null;
  readonly packages: Readonly<Record<string, string>>;
}

/** What a side tells about itself. */
export interface SideReport {
  readonly machine: MachineReport;
  readonly software: SoftwareReport;
}

/** A scenario as it was run, for a report that needs nothing but the file. */
export interface ScenarioRecord {
  readonly name: string;
  readonly group: string;
  readonly about: string;
  readonly load: string;
  readonly packages: readonly string[];
}

/** A pair of scenario and target that was not measured. */
export interface SkippedPair {
  readonly scenario: string;
  readonly target: string;
  readonly reason: string;
}

/** The file of one run. */
export interface LabResult {
  readonly format: number;
  readonly startedAt: string;
  readonly updatedAt: string;
  readonly isComplete: boolean;
  readonly commandLine: string;
  readonly options: LabOptions;
  readonly server: SideReport;
  readonly load: SideReport;
  readonly scenarios: readonly ScenarioRecord[];
  readonly targets: readonly TargetRecord[];
  readonly skipped: readonly SkippedPair[];
  readonly measurements: readonly Measurement[];
}

interface TargetRecord {
  readonly name: string;
  readonly about: string;
}

/** Both machines as they are now. */
export type RunSides = Pick<LabResult, 'server' | 'load'>;
