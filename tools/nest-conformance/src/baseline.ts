import { InvalidBaselineError } from './errors/invalid-baseline.error.ts';
import type { BaselineDiff, ConformanceBaselineFile } from './types/baseline.ts';

/** Compares a conformance run with the committed list of passing cases. */
export abstract class ConformanceBaseline {
  public static compare(baseline: ConformanceBaselineFile, passing: string[]): BaselineDiff {
    const passingNow = new Set(passing);
    const expected = new Set(baseline.passing);

    return {
      regressed: baseline.passing.filter((id) => !passingNow.has(id)),
      newlyPassing: passing.filter((id) => !expected.has(id)).toSorted(),
    };
  }

  /** What the control, a run on NodeAdapter, tells about the baseline; empty when it agrees. */
  public static describeControl(
    baseline: ConformanceBaselineFile,
    passing: string[],
    failing: string[],
  ): string[] {
    const known = new Set(baseline.failingOnControl);
    const { regressed } = ConformanceBaseline.compare(baseline, passing);
    const unknown = failing.filter((id) => !known.has(id));

    return [
      ...regressed.map((id) => `Counted for BunAdapter, but fails on the control: ${id}`),
      ...unknown.map((id) => `Fails on the control, and is not listed as such: ${id}`),
    ];
  }

  /** The baseline file for a run: sorted and without duplicates, so updates diff cleanly. */
  public static build(
    tag: string,
    passing: string[],
    failingOnControl: string[],
  ): ConformanceBaselineFile {
    return {
      tag,
      passing: ConformanceBaseline.sortUnique(passing),
      failingOnControl: ConformanceBaseline.sortUnique(failingOnControl),
    };
  }

  private static sortUnique(ids: string[]): string[] {
    return [...new Set(ids)].toSorted();
  }

  public static format(baseline: ConformanceBaselineFile): string {
    return `${JSON.stringify(baseline, null, 2)}\n`;
  }

  /** Reads a committed baseline file; fails on anything but a tag and lists of case ids. */
  public static parse(text: string): ConformanceBaselineFile {
    const value: unknown = JSON.parse(text);

    if (!ConformanceBaseline.isBaseline(value)) throw new InvalidBaselineError();

    return value;
  }

  private static isBaseline(value: unknown): value is ConformanceBaselineFile {
    return (
      typeof value === 'object' &&
      value !== null &&
      'tag' in value &&
      typeof value.tag === 'string' &&
      'passing' in value &&
      ConformanceBaseline.isCaseList(value.passing) &&
      'failingOnControl' in value &&
      ConformanceBaseline.isCaseList(value.failingOnControl)
    );
  }

  private static isCaseList(value: unknown): value is string[] {
    return Array.isArray(value) && value.every((id) => typeof id === 'string');
  }

  /** What to tell the author; empty when the run matches the baseline. */
  public static describe(diff: BaselineDiff): string[] {
    const lines: string[] = [];

    if (diff.regressed.length > 0) {
      lines.push(
        'Cases that passed before and fail now:',
        ...diff.regressed.map((id) => `  - ${id}`),
      );
    }

    if (diff.newlyPassing.length > 0) {
      lines.push(
        'Cases that pass now; record them with `bunx nx run nest-conformance:baseline:update`:',
        ...diff.newlyPassing.map((id) => `  + ${id}`),
      );
    }

    return lines;
  }
}
