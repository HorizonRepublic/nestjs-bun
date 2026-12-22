/** What the request stream fails with when its client leaves; named and coded as Node's. */
export class RequestAbortedError extends Error {
  public override readonly name = 'RequestAbortedError';
  public readonly code = 'ECONNRESET';

  public constructor() {
    super('aborted');
  }
}
