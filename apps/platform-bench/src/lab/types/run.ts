import type { GeneratorInfo, MetricValues, RoundNoise } from './result.ts';

/** The numbers of one measurement and what speaks against them. */
export interface MeterReading {
  readonly generator: GeneratorInfo;
  readonly values: MetricValues;
  readonly noise: RoundNoise;
  readonly problems: readonly string[];
  readonly warnings: readonly string[];
}
