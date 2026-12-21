import { HttpStatus } from '@nestjs/common';

import { RequestBodyError } from '../errors/request-body.error.ts';

/**
 * Reads a whole request body, up to a limit in bytes.
 *
 * Why: Bun's own limit is 128 MB and answers without Nest's exception layer.
 */
export abstract class BodyReader {
  /** Reads the body by its Content-Length header; throws a 413 past the limit. */
  public static read(request: Request, length: string | null, limit: number): Promise<Uint8Array> {
    // A stream costs several times more, so only a body of unknown length is read as one
    if (length === null) return BodyReader.readStream(request, limit);

    const size = Number(length);

    // Bun lets a repeated length through as "7, 7"
    if (Number.isNaN(size)) {
      throw new RequestBodyError(HttpStatus.BAD_REQUEST, 'invalid content length');
    }

    if (size > limit) throw BodyReader.buildTooLargeError();

    return request.bytes();
  }

  private static async readStream(request: Request, limit: number): Promise<Uint8Array> {
    // One buffer, as the client may cut the body into chunks of a byte
    const sink = new Bun.ArrayBufferSink();
    let size = 0;

    sink.start({ asUint8Array: true });

    for await (const chunk of request.body ?? []) {
      size += chunk.length;

      if (size > limit) throw BodyReader.buildTooLargeError();

      sink.write(chunk);
    }

    return new Uint8Array(sink.end());
  }

  private static buildTooLargeError(): RequestBodyError {
    return new RequestBodyError(HttpStatus.PAYLOAD_TOO_LARGE, 'request entity too large');
  }
}
