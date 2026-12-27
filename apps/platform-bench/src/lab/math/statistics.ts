import type { ValueRange } from '../types/statistics.ts';

/** The little statistics that a few rounds allow. */
export abstract class Statistics {
  public static calculateMedian(values: readonly number[]): number {
    const sorted = values.toSorted((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    const upper = sorted[middle] ?? Number.NaN;

    return sorted.length % 2 === 1 ? upper : ((sorted[middle - 1] ?? Number.NaN) + upper) / 2;
  }

  public static summarize(values: readonly number[]): ValueRange {
    return {
      median: Statistics.calculateMedian(values),
      min: Math.min(...values),
      max: Math.max(...values),
      count: values.length,
    };
  }

  /** Whether some value of one side lies among those of the other. */
  public static overlap(left: ValueRange, right: ValueRange): boolean {
    return left.min <= right.max && right.min <= left.max;
  }
}
