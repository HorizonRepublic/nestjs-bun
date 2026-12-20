/** An environment variable that tunes the benchmark has a value it cannot use. */
export class InvalidBenchSettingError extends Error {
  public override readonly name = 'InvalidBenchSettingError';

  public constructor(name: string, value: string, expected: string) {
    super(`${name}="${value}" is invalid; use ${expected}.`);
  }
}
