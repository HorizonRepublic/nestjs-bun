import type { MetricInfo } from './metrics.ts';
import type { ValueRange } from './statistics.ts';

export type Verdict = 'better' | 'worse' | 'within the spread' | 'too small' | 'too few rounds';

/** One number of one target before and after. */
export interface ComparedValue {
  readonly scenario: string;
  readonly target: string;
  readonly metric: MetricInfo;
  readonly before: ValueRange;
  readonly after: ValueRange;

  /** The change of the median as a part of the one before. */
  readonly change: number;
  readonly verdict: Verdict;
}
