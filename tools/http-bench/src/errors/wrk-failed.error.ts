/** wrk exited with an error or reported no requests, so its numbers cannot be used. */
export class WrkFailedError extends Error {
  public override readonly name = 'WrkFailedError';

  public constructor(url: string, output: string) {
    super(`wrk produced no usable result for ${url}; its output was:\n${output}`);
  }
}
