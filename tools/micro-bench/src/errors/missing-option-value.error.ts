/** A command line flag was given without the value that must follow it. */
export class MissingOptionValueError extends Error {
  public override readonly name = 'MissingOptionValueError';

  public constructor(flag: string, example: string) {
    super(`${flag} needs a value after it, for example ${flag} ${example}.`);
  }
}
