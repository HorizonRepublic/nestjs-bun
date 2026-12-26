import type { Readable } from 'node:stream';

import { HttpStatus, RequestMethod } from '@nestjs/common';

import { HttpHeader } from '../adapters/utils/http-header.ts';
import { Time } from '../adapters/utils/time.ts';
import { RequestAbortedError } from '../errors/request-aborted.error.ts';
import { RequestBodyError } from '../errors/request-body.error.ts';
import type { BodyErrorDetails } from '../types/body-error.ts';
import type { SharedBody } from '../types/body-parser.ts';

/**
 * Reads a whole request body, up to a limit in bytes.
 *
 * Why: Bun's own limit is 128 MB and answers without Nest's exception layer.
 */
export abstract class BodyReader {
  // Bun.serve hands over no body for these, whatever the headers say
  private static readonly methodsWithoutBody: ReadonlySet<string> = new Set([
    RequestMethod[RequestMethod.GET],
    RequestMethod[RequestMethod.HEAD],
  ]);

  private static readonly longestDrop: number = Time.toMs({ seconds: 10 });

  // Below the 128 MB of Bun, which answers by itself
  private static readonly largestDrop = 100 * 2 ** 20;

  private static readonly emptyLength = '0';
  private static readonly closing = /(?:^|,)\s*close\s*(?:,|$)/i;

  /** Whether the client has a body to send, which may still be on its way. */
  public static isExpected(request: Request): boolean {
    // Not the headers of a GET: Bun builds them once they are asked for
    return !BodyReader.isForbidden(request.method) && BodyReader.isAnnounced(request.headers);
  }

  /**
   * Whether an answer before the end of a large body gets lost: with "Connection: close" Bun stops
   * reading then, and a client that reads only once it has sent everything waits until it is cut.
   */
  public static losesEarlyAnswer({ headers }: Request): boolean {
    return BodyReader.closing.test(headers.get(HttpHeader.connection) ?? '');
  }

  /** Reads what is left of a refused body and keeps none of it, as Node's parsers do. */
  public static async drop({ body, bodyUsed }: Request, onPart?: () => void): Promise<void> {
    if (body !== null && !bodyUsed && !body.locked) await BodyReader.dropRest(body, onPart);
  }

  private static async dropRest(
    body: ReadableStream<Uint8Array>,
    onPart?: () => void,
  ): Promise<void> {
    const reader = body.getReader();
    let size = 0;

    // A client that reads while it sends gets its answer then, and so does one that has stopped
    const timer = setTimeout(() => {
      BodyReader.ignore(reader.cancel());
    }, BodyReader.longestDrop);

    try {
      while (size <= BodyReader.largestDrop) {
        // oxlint-disable-next-line no-await-in-loop -- one part after the other
        const { done, value } = await reader.read();

        if (done) return;

        size += value.length;
        onPart?.();
      }

      BodyReader.ignore(reader.cancel());
    } catch {
      // The client has left
    } finally {
      clearTimeout(timer);
    }
  }

  // The refusal is what counts, not a source that fails to stop
  private static ignore(cancelled: Promise<void>): void {
    cancelled.catch(() => undefined);
  }

  /** Waits as long for a body that somebody else reads. */
  public static async outlast(source: Readable): Promise<void> {
    if (source.destroyed || source.readableEnded) return;

    const { promise, resolve } = Promise.withResolvers<void>();
    const timer = setTimeout(resolve, BodyReader.longestDrop);

    // Its "close" comes after an error too
    source.once('end', resolve);
    source.once('close', resolve);
    source.resume();

    await promise;
    clearTimeout(timer);
  }

  /** The same by the headers alone, for a method that may have a body. */
  public static isAnnounced(headers: Headers): boolean {
    const length = headers.get(HttpHeader.contentLength);

    return length === null
      ? headers.has(HttpHeader.transferEncoding)
      : length !== BodyReader.emptyLength;
  }

  public static isForbidden(method: string): boolean {
    return BodyReader.methodsWithoutBody.has(method);
  }

  /** Reads the body by its Content-Length header; throws a 413 past the limit. */
  public static read(
    request: Request,
    length: string | null,
    limit: number,
    onPart?: () => void,
  ): Promise<Uint8Array> {
    if (length !== null) BodyReader.assertLength(length, limit);

    // A stream costs several times more, so only where the length is unknown or parts count
    return length === null || onPart !== undefined
      ? BodyReader.readStream(request, limit, onPart)
      : request.bytes();
  }

  /** Of a request without a server of its own, whose header may tell anything. */
  public static async readUnmeasured(
    request: Request,
    length: string | null,
    limit: number,
    onPart?: () => void,
  ): Promise<Uint8Array> {
    const bytes = await BodyReader.read(request, null, limit, onPart);

    BodyReader.assertMatch(bytes, length);

    return bytes;
  }

  /** Throws for a body of another size than its header has told. */
  public static assertMatch({ length: received }: Uint8Array, length: string | null): void {
    const expected = Number(length);

    if (length === null || expected === received) return;

    throw new RequestBodyError(
      HttpStatus.BAD_REQUEST,
      'request size did not match content length',
      {
        type: RequestBodyError.types.length,
        details: { expected, length: expected, received },
      },
    );
  }

  /** The same as UTF-8 text. */
  public static readText(request: Request, length: string, limit: number): Promise<string> {
    BodyReader.assertLength(length, limit);

    return request.text();
  }

  /** Throws for a header that tells of too much, before anything is read. */
  public static assertLength(length: string, limit: number): void {
    const size = Number(length);

    // Bun lets a repeated length through as "7, 7"
    if (Number.isNaN(size)) {
      throw new RequestBodyError(HttpStatus.BAD_REQUEST, 'invalid content length', {
        type: RequestBodyError.types.length,
      });
    }

    if (size > limit) {
      throw BodyReader.buildTooLargeError({ limit, length: size, expected: size });
    }
  }

  /**
   * Reads a body that others listen to as well; throws a 413 past the limit, and a 400 for one that
   * they have read a part of, or half of it would be parsed as the whole.
   */
  public static async readShared(
    source: SharedBody,
    length: string | null,
    limit: number,
  ): Promise<Uint8Array> {
    if (length !== null) BodyReader.assertLength(length, limit);

    const isBegun = source.readableDidRead;
    const bytes = await BodyReader.readRest(source, limit);

    // Not by the header, which a body in chunks does not have
    if (isBegun && bytes.length !== source.receivedSize) {
      throw new RequestBodyError(HttpStatus.BAD_REQUEST, 'a part of the body was read before', {
        type: RequestBodyError.types.length,
      });
    }

    return bytes;
  }

  private static readRest(source: Readable, limit: number): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
      const abort = (): void => {
        reject(new RequestAbortedError());
      };

      // The client has left before the parser came: no event is still to come
      if (source.destroyed) {
        abort();

        return;
      }

      const sink = BodyReader.openSink();
      let size = 0;

      source.on('data', (part: Buffer | string) => {
        const bytes =
          typeof part === 'string' ? Buffer.from(part, source.readableEncoding ?? 'utf8') : part;

        size += bytes.length;

        if (size > limit) reject(BodyReader.buildTooLargeError({ limit, received: size }));
        else sink.write(bytes);
      });

      source.once('end', () => {
        resolve(new Uint8Array(sink.end()));
      });

      source.once('error', reject);
      source.once('close', abort);

      // Middleware may have paused it, and nobody else would go on
      source.resume();
    });
  }

  /** The same bytes as a Buffer; not free, so only where one is needed. */
  public static viewAsBuffer(bytes: Uint8Array): Buffer {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  // One buffer, as the client may cut the body into chunks of a byte
  private static openSink(): Bun.ArrayBufferSink {
    const sink = new Bun.ArrayBufferSink();

    sink.start({ asUint8Array: true });

    return sink;
  }

  private static async readStream(
    request: Request,
    limit: number,
    onPart?: () => void,
  ): Promise<Uint8Array> {
    const { body } = request;
    const sink = BodyReader.openSink();
    let size = 0;

    for await (const chunk of body?.values({ preventCancel: true }) ?? []) {
      size += chunk.length;
      onPart?.();

      if (size > limit) break;

      sink.write(chunk);
    }

    const bytes = new Uint8Array(sink.end());

    if (size <= limit || body === null) return bytes;

    if (BodyReader.losesEarlyAnswer(request)) await BodyReader.dropRest(body, onPart);
    else BodyReader.ignore(body.cancel());

    throw BodyReader.buildTooLargeError({ limit, received: size });
  }

  public static buildTooLargeError(details: BodyErrorDetails): RequestBodyError {
    return new RequestBodyError(HttpStatus.PAYLOAD_TOO_LARGE, 'request entity too large', {
      type: RequestBodyError.types.tooLarge,
      details,
    });
  }
}
