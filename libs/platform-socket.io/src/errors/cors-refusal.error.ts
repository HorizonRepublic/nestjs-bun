/** The function given as `cors` or `cors.origin` has refused a client with an error, or has failed. */
export class CorsRefusalError extends Error {
  public override readonly name = 'CorsRefusalError';

  public constructor(
    cause: unknown,

    /** Whether it has thrown, which is a mistake in it and belongs into the log. */
    public readonly isFailure: boolean,
  ) {
    super('The check of the origin has refused a client', { cause });
  }
}
