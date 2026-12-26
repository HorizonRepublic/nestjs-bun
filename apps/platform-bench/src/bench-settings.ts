import { InvalidBenchSettingError } from './errors/invalid-bench-setting.error.ts';

/** Benchmark settings that environment variables can override. */
export abstract class BenchSettings {
  private static readonly wrkDuration = /^\d+[smh]$/;

  /** A whole number of 1 or more from `name`, or `fallback` when it is unset. */
  public static readPositiveInteger(name: string, fallback: number): number {
    const value = process.env[name];

    if (value === undefined) return fallback;

    const parsed = Number(value);

    if (!Number.isInteger(parsed) || parsed < 1) {
      throw new InvalidBenchSettingError(name, value, 'a whole number of 1 or more');
    }

    return parsed;
  }

  /** Names separated by commas from `name`, or all the known ones when it is unset. */
  public static readNames(name: string, known: string[]): string[] {
    const value = process.env[name];

    if (value === undefined) return known;

    const names = value.split(',');

    if (!names.every((chosen) => known.includes(chosen))) {
      throw new InvalidBenchSettingError(name, value, `names out of: ${known.join(', ')}`);
    }

    return names;
  }

  /** A wrk duration such as 8s from `name`, or `fallback` when it is unset. */
  public static readWrkDuration(name: string, fallback: string): string {
    const value = process.env[name] ?? fallback;

    if (!BenchSettings.wrkDuration.test(value)) {
      throw new InvalidBenchSettingError(name, value, 'a duration such as 8s');
    }

    return value;
  }
}
