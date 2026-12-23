/** An option of `httpsOptions` is missing or cannot be used; never quotes its value. */
export class InvalidTlsOptionError extends TypeError {
  public override readonly name = 'InvalidTlsOptionError';

  public constructor(option: string, expected: string) {
    super(`"${option}" of httpsOptions is invalid: use ${expected}.`);
  }
}
