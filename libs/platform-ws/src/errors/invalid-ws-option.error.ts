/** An option has a value BunWsAdapter cannot use. */
export class InvalidWsOptionError extends Error {
  public override readonly name = 'InvalidWsOptionError';

  public constructor(option: string, value: unknown, expected: string) {
    const got = typeof value === 'number' ? value : typeof value;

    super(`Option "${option}" of BunWsAdapter is invalid: got ${got}; use ${expected}.`);
  }
}
