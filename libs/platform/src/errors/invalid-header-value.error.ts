/**
 * Thrown for a response header value that HTTP cannot carry; the value itself is not shown.
 *
 * @publicApi
 */
export class InvalidHeaderValueError extends TypeError {
  public override readonly name = 'InvalidHeaderValueError';

  /** Node's, by which libraries know it. */
  public readonly code: 'ERR_INVALID_CHAR' | 'ERR_HTTP_INVALID_HEADER_VALUE';

  public constructor(header: string, isMissing = false) {
    super(
      isMissing
        ? `The value of the "${header}" header is missing.`
        : `The value of the "${header}" header has a character HTTP does not allow; encode it.`,
    );

    this.code = isMissing ? 'ERR_HTTP_INVALID_HEADER_VALUE' : 'ERR_INVALID_CHAR';
  }
}
