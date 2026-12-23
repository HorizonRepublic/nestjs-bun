/** An option has a value BunIoAdapter cannot use. */
export class InvalidIoOptionError extends Error {
  public override readonly name = 'InvalidIoOptionError';

  public constructor(option: string, value: unknown, expected: string) {
    const got = typeof value === 'number' ? value : typeof value;

    super(`Option "${option}" of BunIoAdapter is invalid: got ${got}; use ${expected}.`);
  }
}
