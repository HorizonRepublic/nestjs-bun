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

  /** The baseline file for a run: sorted and without duplicates, so updates diff cleanly. */
  public static build(tag: string, passing: string[]): ConformanceBaselineFile {
    const unique = [...new Set(passing)].toSorted();

    return { tag, passing: unique };
  }

  public static format(baseline: ConformanceBaselineFile): string {
    return `${JSON.stringify(baseline, null, 2)}\n`;
  }

  /** Reads a committed baseline file; fails on anything but a tag and a list of case ids. */
  public static parse(text: string): ConformanceBaselineFile {
    const value: unknown = JSON.parse(text);
    const isObject = typeof value === 'object' && value !== null;
    const tag = isObject && 'tag' in value ? value.tag : undefined;
    const passing = isObject && 'passing' in value ? value.passing : undefined;
    const isCaseList = Array.isArray(passing) && passing.every((id) => typeof id === 'string');

    if (typeof tag !== 'string' || !isCaseList) throw new InvalidBaselineError();

    return { tag, passing };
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
