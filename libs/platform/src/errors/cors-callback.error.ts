/** An origin function or options delegate of CORS failed without an error of its own. */
export class CorsCallbackError extends Error {
  public override readonly name = 'CorsCallbackError';

  public constructor() {
    super('CORS callback failed');
  }
}
