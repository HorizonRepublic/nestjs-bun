import type { GeneratorInfo, MetricValues, RoundNoise } from './result.ts';

/** The numbers of one measurement and what speaks against them. */
export interface MeterReading {
  readonly generator: GeneratorInfo;
  readonly values: MetricValues;
  readonly noise: RoundNoise;
  readonly problems: readonly string[];
  readonly warnings: readonly string[];
}

/** Why a run ended. */
export type RunEnd = 'complete' | 'out of time' | 'too little free memory' | 'too many failures';

/** Prints a line for the one who watches. */
export type LinePrinter = (line: string) => void;

/** What came out of a run. */
export interface RunOutcome {
  readonly end: RunEnd;

  /** Measurements without numbers. */
  readonly invalid: number;

  /** All measurements in the file. */
  readonly count: number;
}
