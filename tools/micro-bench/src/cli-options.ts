import { MissingOptionValueError } from './errors/missing-option-value.error.ts';

/** Reads "--name value" options of the bench commands. */
export abstract class CliOptions {
  private static readonly optionStart = '--';

  /** The value after a flag, or undefined without the flag; a flag without a value throws. */
  public static read(argv: readonly string[], flag: string, example: string): string | undefined {
    const index = argv.indexOf(flag);

    if (index === -1) return undefined;

    const value = argv[index + 1];

    // Checked before any bench runs, so a typo fails before minutes of measuring
    if (value === undefined || value.startsWith(CliOptions.optionStart)) {
      throw new MissingOptionValueError(flag, example);
    }

    return value;
  }
}
