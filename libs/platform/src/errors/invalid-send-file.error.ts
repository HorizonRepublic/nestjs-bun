/** `response.sendFile()` or `app.useStaticAssets()` was called with something it cannot use. */
export class InvalidSendFileError extends TypeError {
  public override readonly name = 'InvalidSendFileError';

  public constructor(part: string, expected: string) {
    super(`The ${part} of a file to send is invalid: use ${expected}.`);
  }
}
