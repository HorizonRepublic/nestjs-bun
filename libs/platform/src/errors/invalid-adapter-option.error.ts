/** A BunAdapter option has a value the adapter cannot use. */
export class InvalidAdapterOptionError extends Error {
  public override readonly name = 'InvalidAdapterOptionError';

  public constructor(option: string, value: unknown, expected: string) {
    const got = typeof value === 'number' ? value : typeof value;

    super(`Option "${option}" of BunAdapter is invalid: got ${got}; use ${expected}.`);
  }
}
