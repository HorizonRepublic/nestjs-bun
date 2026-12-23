import { STATUS_CODES } from 'node:http';

import type { BinaryBody } from '../../types/response.ts';
import { MediaType } from './media-type.ts';

/** What kind of value a Nest handler returned, which decides how the reply is encoded. */
export abstract class Reply {
  private static readonly unknownStatus = 'Error';
  private static readonly pipeMethod = 'pipe';
  private static readonly encodedText = 'text/plain';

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
  public static isBinary(body: unknown): body is BinaryBody {
    return ArrayBuffer.isView(body) || body instanceof ArrayBuffer;
  }

  /** A stream of Node, or what has its pipe(), such as the "form-data" package. */
  public static isPipe(body: unknown): body is NodeJS.ReadableStream {
    return (
      typeof body === 'object' &&
      body !== null &&
      Reply.pipeMethod in body &&
      typeof body[Reply.pipeMethod] === 'function'
    );
  }

  /** Streams, files and Web responses; as JSON they would lose their content. */
  public static isStream(body: unknown): boolean {
    return (
      Reply.isPipe(body) ||
      body instanceof ReadableStream ||
      body instanceof Blob ||
      body instanceof Response
    );
  }

  /** The type of a body that came without one; encoded text is not in UTF-8. */
  public static nameType(body: string | BinaryBody, isEncoded: boolean): string {
    if (isEncoded) return Reply.encodedText;

    return typeof body === 'string' ? MediaType.plainText : MediaType.octetStream;
  }

  /** 404 gives "Not Found"; a status without a name gives its number. */
  public static nameStatus(statusCode: number): string {
    return STATUS_CODES[statusCode] ?? String(statusCode);
  }

  /** The status an error body names; Nest's own bodies always do. */
  public static readStatus(body: object): number {
    return 'statusCode' in body && typeof body.statusCode === 'number' ? body.statusCode : 0;
  }

  /** What replaces an Error: its fields may hold secrets, such as a failed call's config. */
  public static describeStatus(statusCode: number): { statusCode: number; message: string } {
    return { statusCode, message: STATUS_CODES[statusCode] ?? Reply.unknownStatus };
  }
}
