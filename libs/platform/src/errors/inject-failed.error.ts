/** The answer to an `inject()` request was cut off before its end, as a client would see it. */
export class InjectFailedError extends Error {
  public override readonly name = 'InjectFailedError';

  public constructor(cause: unknown) {
    super('The answer to the inject() request ended before it was complete', { cause });
  }
}
