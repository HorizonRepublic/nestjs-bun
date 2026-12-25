/**
 * Thrown for a response header value that HTTP cannot carry; the value itself is not shown.
 *
 * @publicApi
 */
export class InvalidHeaderValueError extends Error {
  public override readonly name = 'InvalidHeaderValueError';

  /** Node's, by which libraries know it. */
  public readonly code = 'ERR_INVALID_CHAR';

  public constructor(header: string) {
    super(`The value of the "${header}" header has a character HTTP does not allow; encode it.`);
  }
}
