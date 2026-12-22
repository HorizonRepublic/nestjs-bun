/** A function of the application, such as a CORS origin or a hook, failed without an error of its own. */
export class FailedCallbackError extends Error {
  public override readonly name = 'FailedCallbackError';

  public constructor() {
    super('A callback of the application failed without an error');
  }
}
