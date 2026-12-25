/** The function given as `cors` or `cors.origin` has called back with an error, which refuses a client. */
export class CorsRefusalError extends Error {
  public override readonly name = 'CorsRefusalError';

  public constructor(cause: unknown) {
    super('The check of the origin has refused a client', { cause });
  }
}
