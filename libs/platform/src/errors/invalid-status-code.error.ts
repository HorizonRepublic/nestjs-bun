/** Thrown for a status code no response can have. */
export class InvalidStatusCodeError extends Error {
  public override readonly name = 'InvalidStatusCodeError';

  public constructor(statusCode: unknown, lowest: number, highest: number) {
    super(`Status code ${String(statusCode)} is not valid; use one from ${lowest} to ${highest}.`);
  }
}
