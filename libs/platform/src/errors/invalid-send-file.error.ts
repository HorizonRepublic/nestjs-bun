/** `response.sendFile()` was called with something it cannot use. */
export class InvalidSendFileError extends TypeError {
  public override readonly name = 'InvalidSendFileError';

  public constructor(part: string, expected: string) {
    super(`The ${part} of response.sendFile() is invalid: use ${expected}.`);
  }
}
