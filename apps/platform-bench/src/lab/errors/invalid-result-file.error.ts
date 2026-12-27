/** A file of results cannot be read, resumed or compared. */
export class InvalidResultFileError extends Error {
  public override readonly name = 'InvalidResultFileError';

  public constructor(path: string, reason: string) {
    super(`"${path}" cannot be used: ${reason}.`);
  }
}
