/**
 * A cookie that would break its header, or bring attributes nobody set.
 *
 * @publicApi
 */
export class InvalidCookieError extends Error {
  public override readonly name = 'InvalidCookieError';

  public constructor(part: string) {
    super(`The ${part} of a cookie is invalid.`);
  }
}
