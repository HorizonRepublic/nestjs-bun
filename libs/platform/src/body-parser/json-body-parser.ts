import { HttpStatus, RequestMethod } from '@nestjs/common';

import { HttpHeader } from '../adapters/utils/http-header.ts';
import { MediaType } from '../adapters/utils/media-type.ts';
import { RequestBodyError } from '../errors/request-body.error.ts';
import { BodyReader } from './body-reader.ts';
import { Charset } from './charset.ts';
import { ContentType } from './content-type.ts';
import { JsonGuard } from './json-guard.ts';

/** Parses application/json bodies as NodeAdapter does by default. */
export abstract class JsonBodyParser {
  /** 100 kB, the default of every Nest platform. */
  public static readonly limit: number = 100 * 1024;

  // Bun.serve hands over no body for these, whatever the headers say
  private static readonly methodsWithoutBody: ReadonlySet<string> = new Set([
    RequestMethod[RequestMethod.GET],
    RequestMethod[RequestMethod.HEAD],
  ]);

  private static readonly charsetPrefix = 'utf-';
  private static readonly identityEncoding = 'identity';
  private static readonly notSpace = /[^ \t\n\r\uFEFF]/;

  /**
   * The parsed body, or null when the request has none for this parser.
   * Throws a RequestBodyError, at once or through the promise, for a refused body.
   */
  public static read(request: Request): Promise<unknown> | null {
    if (JsonBodyParser.methodsWithoutBody.has(request.method)) return null;

    // Each header is read once: this runs on every request with a body
    const { headers } = request;
    const contentType = headers.get(HttpHeader.contentType);

    if (contentType === null || !JsonBodyParser.isJson(contentType)) return null;

    const length = headers.get(HttpHeader.contentLength);

    if (length === null && !headers.has(HttpHeader.transferEncoding)) return null;

    const charset =
      contentType === MediaType.json ? Charset.utf8 : JsonBodyParser.readCharset(contentType);

    JsonBodyParser.assertNotCompressed(headers.get(HttpHeader.contentEncoding));

    return JsonBodyParser.parseBody(
      BodyReader.read(request, length, JsonBodyParser.limit),
      charset,
    );
  }

  private static isJson(contentType: string): boolean {
    return (
      contentType === MediaType.json || ContentType.readMediaType(contentType) === MediaType.json
    );
  }

  private static async parseBody(body: Promise<Uint8Array>, charset: string): Promise<unknown> {
    let bytes: Uint8Array;

    try {
      bytes = await body;
    } catch (error) {
      if (error instanceof RequestBodyError) throw error;

      throw new RequestBodyError(HttpStatus.BAD_REQUEST, 'request aborted', { cause: error });
    }

    return JsonBodyParser.parse(Charset.decode(bytes, charset));
  }

  private static readCharset(contentType: string): string {
    const declared = ContentType.readCharset(contentType) ?? '';
    const charset = declared === '' ? Charset.utf8 : declared;

    if (!charset.startsWith(JsonBodyParser.charsetPrefix)) {
      throw Charset.buildUnsupportedError(charset);
    }

    return charset;
  }

  private static assertNotCompressed(header: string | null): void {
    const encoding = (header ?? '').toLowerCase();

    if (encoding !== '' && encoding !== JsonBodyParser.identityEncoding) {
      throw new RequestBodyError(HttpStatus.UNSUPPORTED_MEDIA_TYPE, 'content encoding unsupported');
    }
  }

  private static parse(text: string): unknown {
    // An empty body is a common client mistake
    if (text === '') return {};

    const first = JsonBodyParser.notSpace.exec(text)?.[0];

    if (first !== '{' && first !== '[') {
      throw JsonBodyParser.buildInvalidError(
        first === undefined
          ? 'Unexpected end of JSON input'
          : 'The JSON body must be an object or an array',
      );
    }

    const value = JsonBodyParser.parseJson(text);

    if (JsonGuard.isPoisoned(text, value)) {
      throw JsonBodyParser.buildInvalidError('Object contains forbidden prototype property');
    }

    return value;
  }

  private static parseJson(text: string): unknown {
    try {
      return JSON.parse(text);
    } catch (error) {
      throw JsonBodyParser.buildInvalidError(
        error instanceof Error ? error.message : 'Invalid JSON',
        error,
      );
    }
  }

  private static buildInvalidError(message: string, cause?: unknown): RequestBodyError {
    return new RequestBodyError(HttpStatus.BAD_REQUEST, message, { cause });
  }
}
