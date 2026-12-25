/**
 * Thrown when code answers a request that already has its answer, or changes its headers.
 *
 * @publicApi
 */
export class ResponseAlreadySentError extends Error {
  public override readonly name = 'ResponseAlreadySentError';

  /** Node's, by which libraries know it; `write()` after the end has one of its own there. */
  public readonly code: 'ERR_HTTP_HEADERS_SENT' | 'ERR_STREAM_WRITE_AFTER_END';

  public constructor(isWrite = false) {
    super('The response was already sent; remove the second reply or return after the first one.');
    this.code = isWrite ? 'ERR_STREAM_WRITE_AFTER_END' : 'ERR_HTTP_HEADERS_SENT';
  }
}
