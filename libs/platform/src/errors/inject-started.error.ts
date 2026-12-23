/** Thrown when a request of `inject()` is changed after it was sent. */
export class InjectStartedError extends Error {
  public override readonly name = 'InjectStartedError';

  public constructor() {
    super(
      'This inject() request has already been sent; build it in one go, or set autoStart: false.',
    );
  }
}
