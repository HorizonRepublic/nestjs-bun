import { STATUS_CODES } from 'node:http';
import { Readable } from 'node:stream';

import { StreamableFile } from '@nestjs/common';

import { InvalidChunkError } from '../../errors/invalid-chunk.error.ts';
import { UnsupportedFeatureError } from '../../errors/unsupported-feature.error.ts';
import type { BinaryBody, StatusBody } from '../../types/response.ts';
import { MediaType } from './media-type.ts';

/** What kind of value a Nest handler returned, which decides how the reply is encoded. */
export abstract class Reply {
  private static readonly unknownStatus = 'Error';
  private static readonly pipeMethod = 'pipe';
  private static readonly encodedText = 'text/plain';

  /** Also of a library such as Bluebird: what may still fail. */
  public static isThenable(value: unknown): value is PromiseLike<unknown> {
    return (
      value !== null &&
      (typeof value === 'object' || typeof value === 'function') &&
      'then' in value &&
      typeof value.then === 'function'
    );
  }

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
    return (
      ArrayBuffer.isView(body) || body instanceof ArrayBuffer || body instanceof SharedArrayBuffer
    );
  }

  /** Throws for what end() and write() cannot send, as those of Node do. */
  public static assertChunk(chunk: unknown): void {
    if (typeof chunk === 'string' || Reply.isBinary(chunk)) return;

    throw new InvalidChunkError(chunk === null ? 'null' : typeof chunk);
  }

  /** The same bytes, not copied. */
  public static viewBytes(body: BinaryBody): Uint8Array {
    if (body instanceof Uint8Array) return body;

    return ArrayBuffer.isView(body)
      ? new Uint8Array(body.buffer, body.byteOffset, body.byteLength)
      : new Uint8Array(body);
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

  /** What a stream or a file is sent as; throws for what has no stream of its own to give. */
  public static openStream(body: unknown): StreamableFile {
    if (body instanceof Readable) return new StreamableFile(body);
    if (body instanceof ReadableStream) return new StreamableFile(Readable.fromWeb(body));

    if (body instanceof Blob) {
      const { type, size } = body;

      return new StreamableFile(Readable.fromWeb(body.stream()), {
        ...(type === '' ? {} : { type }),

        // Bun knows no size of a pipe
        ...(Number.isFinite(size) ? { length: size } : {}),
      });
    }

    throw new UnsupportedFeatureError('A Response, or an object with pipe(), in response.send()');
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

  /** The status an error body names; Nest's own do, and a web stream may fail with any value. */
  public static readStatus(body: unknown): number {
    const status: unknown = Object(body).statusCode;

    return typeof status === 'number' ? status : 0;
  }

  /** The same of an error, which may name it as `status` too. */
  public static readErrorStatus(error: unknown): number {
    const { status }: { status?: unknown } = Object(error);

    return Reply.readStatus(error) || (typeof status === 'number' ? status : 0);
  }

  /** What replaces an Error: its fields may hold secrets, such as a failed call's config. */
  public static describeStatus(statusCode: number): StatusBody {
    return { statusCode, message: STATUS_CODES[statusCode] ?? Reply.unknownStatus };
  }
}
