/**
 * Thrown when code answers a request that already has its answer, or changes its headers.
 *
 * @publicApi
 */
export class ResponseAlreadySentError extends Error {
  public override readonly name = 'ResponseAlreadySentError';

  public constructor() {
    super('The response was already sent; remove the second reply or return after the first one.');
  }
}
