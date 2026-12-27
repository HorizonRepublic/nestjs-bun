/** wrk was asked for where it is not installed. */
export class MissingWrkError extends Error {
  public override readonly name = 'MissingWrkError';

  public constructor() {
    super(
      'wrk is not on the PATH; build it with scripts/build-wrk.sh or use --generator built-in.',
    );
  }
}
