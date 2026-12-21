/** A command line flag was given a value it cannot use. */
export class InvalidOptionValueError extends Error {
  public override readonly name = 'InvalidOptionValueError';

  public constructor(flag: string, value: string, example: string) {
    super(`${flag} got "${value}"; give a number above zero, for example ${flag} ${example}.`);
  }
}
