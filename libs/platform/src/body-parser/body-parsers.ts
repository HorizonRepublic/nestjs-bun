import { HttpStatus } from '@nestjs/common';

import type { BunHttpRequest } from '../adapters/bun-http-request.ts';
import { HttpHeader } from '../adapters/utils/http-header.ts';
import { RequestBodyError } from '../errors/request-body.error.ts';
import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import type {
  BodyMatch,
  BunBodyParserOptionsMap,
  BunBodyParserType,
} from '../types/body-parser.ts';
import { BodyInflater } from './body-inflater.ts';
import type { BodyParser } from './body-parser.ts';
import { BodyReader } from './body-reader.ts';
import { Charset } from './charset.ts';
import { ContentType } from './content-type.ts';
import { JsonBodyParser } from './json-body-parser.ts';
import { RawBodyParser } from './raw-body-parser.ts';
import { TextBodyParser } from './text-body-parser.ts';
import { UrlencodedBodyParser } from './urlencoded-body-parser.ts';

/**
 * The body parsers of an application; the first that takes a request reads it.
 *
 * Why: the choice is made once per Content-Type, as clients repeat the same one.
 */
export class BodyParsers {
  private readonly parsers: BodyParser[] = [];
  private readonly types = new Set<string>();
  private hasMatchers = false;

  // The last header and its parser; a function as "type" turns this off
  private lastContentType: string | null = null;
  private lastMatch: BodyMatch | null = null;

  /** The largest body any parser takes, as it is sent. */
  public get highestLimit(): number {
    return BodyInflater.widenLimit(Math.max(0, ...this.parsers.map(({ limit }) => limit)));
  }

  public has(type: BunBodyParserType): boolean {
    return this.types.has(type);
  }

  public add(
    type: string,
    options: BunBodyParserOptionsMap[BunBodyParserType],
    keepsRawBody: boolean,
  ): void {
    const parser = BodyParsers.create(type, options, keepsRawBody);

    this.parsers.push(parser);
    this.types.add(type);
    this.hasMatchers ||= parser.matcher !== null;
    this.lastContentType = null;
  }

  /**
   * The parsed body, or null when no parser takes the request.
   * Throws a RequestBodyError, at once or through the promise, for a refused body.
   */
  public read(request: BunHttpRequest): Promise<unknown> | null {
    if (this.parsers.length === 0 || BodyReader.isForbidden(request.originalMethod)) return null;

    // Each header is read once: this runs on every request with a body
    const { headers } = request.webRequest;
    const contentType = headers.get(HttpHeader.contentType) ?? '';

    if (contentType === '' && !this.hasMatchers) return null;

    const length = headers.get(HttpHeader.contentLength);

    if (length === null && !headers.has(HttpHeader.transferEncoding)) return null;

    // Only now, as the body may be one that is worked out when it is asked for
    if (BodyParsers.isDone(request)) return null;

    return this.readTyped(contentType, request, length);
  }

  private readTyped(
    contentType: string,
    request: BunHttpRequest,
    length: string | null,
  ): Promise<unknown> | null {
    try {
      const match = this.find(contentType, request);

      return match === null ? null : BodyParsers.readOnce(match, request, length);
    } catch (error) {
      // Refused before anything was read of it, such as for its length
      if (BodyParsers.holdsAnswer(request)) return BodyParsers.refuseAtEnd(error, request);

      request.liftLimit();

      throw error;
    }
  }

  // Not of a charset that this parser does not know: another one may take it
  private static readOnce(
    match: BodyMatch,
    request: BunHttpRequest,
    length: string | null,
  ): Promise<unknown> {
    try {
      return BodyParsers.readMatch(match, request, length);
    } catch (error) {
      request.isBodyRefused = true;

      throw error;
    }
  }

  private static holdsAnswer(request: BunHttpRequest): boolean {
    return BodyReader.losesEarlyAnswer(request.webRequest);
  }

  // For the time limit of the answer, if it has one
  private static listenForParts({ res }: BunHttpRequest): (() => void) | undefined {
    if (!res.isLimited) return undefined;

    return () => {
      res.refreshTimeout();
    };
  }

  private static async refuseAtEnd(error: unknown, request: BunHttpRequest): Promise<never> {
    if (request.isShared) await BodyReader.outlast(request);
    else await BodyReader.drop(request.webRequest, BodyParsers.listenForParts(request));

    request.liftLimit();

    throw error;
  }

  // Refused, set by middleware, or read as a raw or multipart reader does
  private static isDone(request: BunHttpRequest): boolean {
    return (
      request.isBodyRefused || (request.isTaken && !request.isLost) || request.isSet(request.body)
    );
  }

  private static isUnwatched({ wasShown, isShared, isMeasured, res }: BunHttpRequest): boolean {
    return !wasShown && !isShared && isMeasured && !res.isLimited;
  }

  private static readMatch(
    match: BodyMatch,
    request: BunHttpRequest,
    length: string | null,
  ): Promise<unknown> {
    // Half of a body must not pass for none
    if (request.isLost) throw BodyParsers.buildAbortedError();

    const { limit, inflates } = match.parser;
    const encoding = request.webRequest.headers.get(HttpHeader.contentEncoding);
    const decompress = BodyInflater.find(encoding, inflates);

    // Bun decodes UTF-8 itself, faster than we can from the bytes. Not for middleware, which may
    // still ask for the bytes as they were sent, nor with a limit, which has to hear of each part
    const isUtf8Text =
      decompress === null &&
      match.charset === Charset.utf8 &&
      !match.parser.keepsRawBody &&
      BodyParsers.isUnwatched(request);

    if (isUtf8Text && length !== null) {
      return BodyParsers.parse(
        BodyReader.readText(request.webRequest, length, limit),
        match,
        request,
      );
    }

    if (decompress === null) {
      return BodyParsers.parse(BodyParsers.readBytes(request, length, limit), match, request);
    }

    const compressed = BodyParsers.readCompressed(request, length, limit);

    return BodyParsers.parse(BodyInflater.inflate(compressed, decompress, limit), match, request);
  }

  // It may take a little more than the limit as it is sent, but its error names the limit that is set
  private static async readCompressed(
    request: BunHttpRequest,
    length: string | null,
    limit: number,
  ): Promise<Uint8Array> {
    try {
      return await BodyParsers.readBytes(request, length, BodyInflater.widenLimit(limit));
    } catch (error) {
      const isTooLarge =
        error instanceof RequestBodyError && error.statusCode === HttpStatus.PAYLOAD_TOO_LARGE;

      if (isTooLarge) Reflect.set(error, 'limit', limit);

      throw error;
    }
  }

  // Middleware that listens for the body as well gets the same bytes
  private static readBytes(
    request: BunHttpRequest,
    length: string | null,
    limit: number,
  ): Promise<Uint8Array> {
    if (request.isShared) {
      return request.limitWhole(() => BodyParsers.readShared(request, length, limit));
    }

    // Bun.serve reads no more than the header says, others may
    if (length !== null && !request.isMeasured) BodyReader.assertLength(length, limit);

    const { webRequest } = request;
    const onPart = BodyParsers.listenForParts(request);

    const bytes = request.isMeasured
      ? BodyReader.read(webRequest, length, limit, onPart)
      : BodyReader.readUnmeasured(webRequest, length, limit, onPart);

    request.lend(bytes);

    return bytes;
  }

  private static async readShared(
    request: BunHttpRequest,
    length: string | null,
    limit: number,
  ): Promise<Uint8Array> {
    try {
      const bytes = await BodyReader.readShared(request, length, limit);

      if (!request.isMeasured) BodyReader.assertMatch(bytes, length);

      return bytes;
    } catch (error) {
      if (BodyParsers.holdsAnswer(request)) await BodyReader.outlast(request);

      throw error;
    }
  }

  private static buildAbortedError(cause?: unknown): RequestBodyError {
    return new RequestBodyError(HttpStatus.BAD_REQUEST, 'request aborted', {
      cause,
      type: RequestBodyError.types.aborted,
      details: { code: 'ECONNABORTED' },
    });
  }

  private static create(
    type: string,
    options: BunBodyParserOptionsMap[BunBodyParserType],
    keepsRawBody: boolean,
  ): BodyParser {
    switch (type) {
      case 'json':
        return new JsonBodyParser(options, keepsRawBody);
      case 'text':
        return new TextBodyParser(options, keepsRawBody);
      case 'raw':
        return new RawBodyParser(options, keepsRawBody);
      case 'urlencoded':
        return new UrlencodedBodyParser(options, keepsRawBody);
      default:
        throw new UnsupportedFeatureError(`useBodyParser('${type}')`);
    }
  }

  private find(contentType: string, request: BunHttpRequest): BodyMatch | null {
    if (contentType === this.lastContentType) return this.lastMatch;

    const mediaType = ContentType.readMediaType(contentType);

    if (this.hasMatchers) request.show();

    const parser = this.parsers.find((candidate) =>
      candidate.matcher === null ? candidate.takes(mediaType) : candidate.matcher(request),
    );

    const match =
      parser === undefined ? null : { parser, charset: parser.readCharset(contentType) };

    if (!this.hasMatchers) {
      this.lastContentType = contentType;
      this.lastMatch = match;
    }

    return match;
  }

  private static async parse(
    reading: Promise<Uint8Array | string>,
    { parser, charset }: BodyMatch,
    request: BunHttpRequest,
  ): Promise<unknown> {
    let body: Uint8Array | string;

    try {
      body = await reading;
    } catch (error) {
      request.isBodyRefused = true;

      if (BodyParsers.holdsAnswer(request)) {
        await BodyReader.drop(request.webRequest, BodyParsers.listenForParts(request));
      }

      request.giveUp();
      request.liftLimit();

      if (RequestBodyError.isOne(error)) throw error;

      throw BodyParsers.buildAbortedError(error);
    }

    request.finish();

    if (parser.keepsRawBody && typeof body !== 'string') {
      request.rawBody = BodyReader.viewAsBuffer(body);
    }

    return parser.parse(body, charset);
  }
}
