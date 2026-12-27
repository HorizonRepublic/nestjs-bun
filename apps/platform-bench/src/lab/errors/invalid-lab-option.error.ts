/** An option of the command line has a value that it cannot use. */
export class InvalidLabOptionError extends Error {
  public override readonly name = 'InvalidLabOptionError';

  public constructor(option: string, given: string, expected: string) {
    super(`${option} has ${given}; use ${expected}.`);
  }
}
