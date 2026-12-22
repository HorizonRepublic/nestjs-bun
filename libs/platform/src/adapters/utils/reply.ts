import { HttpStatus } from '@nestjs/common';

/** What kind of value a Nest handler returned, which decides how the reply is encoded. */
export abstract class Reply {
  private static readonly unknownStatus = 'Error';
  private static readonly nameSeparator = '_';
  private static readonly wordSeparator = ' ';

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
  public static isBinary(body: unknown): body is NodeJS.ArrayBufferView | ArrayBuffer {
    return ArrayBuffer.isView(body) || body instanceof ArrayBuffer;
  }

  /** The status an error body names; Nest's own bodies always do. */
  public static readStatus(body: object): number {
    return 'statusCode' in body && typeof body.statusCode === 'number' ? body.statusCode : 0;
  }

  /** What replaces an Error: its fields may hold secrets, such as a failed call's config. */
  public static describeStatus(statusCode: number): { statusCode: number; message: string } {
    const words = (HttpStatus[statusCode] ?? Reply.unknownStatus).split(Reply.nameSeparator);

    // BAD_GATEWAY reads "Bad Gateway", as Node names it
    const message = words
      .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1).toLowerCase()}`)
      .join(Reply.wordSeparator);

    return { statusCode, message };
  }
}
