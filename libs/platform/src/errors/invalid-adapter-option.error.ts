/** A BunAdapter option has a value the adapter cannot use. */
export class InvalidAdapterOptionError extends Error {
  public override readonly name = 'InvalidAdapterOptionError';

  public constructor(option: string, problem: string, expected: string) {
    super(`Option "${option}" of BunAdapter is invalid: ${problem}; use ${expected}.`);
  }
}
