/** What kind of value a Nest handler returned, which decides how the reply is encoded. */
export abstract class ReplyBody {
  /** Strings, numbers, booleans and bigints go out as plain text. */
  public static isScalar(body: unknown): body is string | number | boolean | bigint {
    return (
      typeof body === 'string' ||
      typeof body === 'number' ||
      typeof body === 'boolean' ||
      typeof body === 'bigint'
    );
  }

  /** Byte containers go out as `application/octet-stream`. */
  public static isBinary(body: unknown): body is Uint8Array | ArrayBuffer | DataView {
    return body instanceof Uint8Array || body instanceof ArrayBuffer || body instanceof DataView;
  }
}
