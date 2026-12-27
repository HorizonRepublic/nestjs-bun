import { Statistics } from '../math/statistics.ts';
import type { LabResult, Measurement } from '../types/result.ts';
import type { ValueRange } from '../types/statistics.ts';

/** Looks up and sums up the valid measurements of a file. */
export class ResultTable {
  private readonly byPair: ReadonlyMap<string, readonly Measurement[]>;

  public constructor({ measurements }: LabResult) {
    this.byPair = Map.groupBy(measurements, ({ scenario, target }) =>
      ResultTable.writeKey(scenario, target),
    );
  }

  public listValid(scenario: string, target: string): readonly Measurement[] {
    return this.listAll(scenario, target).filter(({ problems }) => problems.length === 0);
  }

  public listAll(scenario: string, target: string): readonly Measurement[] {
    return this.byPair.get(ResultTable.writeKey(scenario, target)) ?? [];
  }

  /** The values of a metric over all valid rounds, or null when there are none. */
  public summarize(scenario: string, target: string, metric: string): ValueRange | null {
    const values = this.listValid(scenario, target)
      .map((measurement) => measurement.values[metric])
      .filter((value): value is number => Number.isFinite(value));

    return values.length === 0 ? null : Statistics.summarize(values);
  }

  private static writeKey(scenario: string, target: string): string {
    return `${scenario} ${target}`;
  }
}
