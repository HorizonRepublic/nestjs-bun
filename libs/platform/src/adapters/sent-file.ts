import { AsyncLocalStorage } from 'node:async_hooks';
import { createReadStream } from 'node:fs';
import type { Stats } from 'node:fs';
import { extname } from 'node:path';

import { HttpStatus } from '@nestjs/common';

import { ResponseAlreadySentError } from '../errors/response-already-sent.error.ts';
import { SendFileError } from '../errors/send-file.error.ts';
import type { FoundFile } from '../types/found-file.ts';
import type { HeaderValue } from '../types/response.ts';
import type {
  ByteRange,
  FileVersion,
  BunSendFileCallback,
  SendFileSettings,
} from '../types/send-file.ts';
import type { BunHttpResponse } from './bun-http-response.ts';
import { EmbeddedFile } from './utils/embedded-file.ts';
import { FileConditions } from './utils/file-conditions.ts';
import { FileFinder } from './utils/file-finder.ts';
import { HttpHeader } from './utils/http-header.ts';
import { HttpMethod } from './utils/http-method.ts';
import { MediaType } from './utils/media-type.ts';

/**
 * What `response.sendFile()` starts: finds the file, answers conditions and ranges.
 *
 * Why not Bun alone: it reads the file and tells its length, but knows neither ETag nor 304.
 */
export class SentFile {
  // An exception filter may send a file itself, whose failure must not call it for ever
  private static readonly failed = new WeakSet<BunHttpResponse>();

  private static readonly contentHeaders: readonly string[] = [
    HttpHeader.contentEncoding,
    HttpHeader.contentLanguage,
    HttpHeader.contentLength,
    HttpHeader.contentRange,
    HttpHeader.contentType,
  ];

  private static readonly lowestSuccess: number = HttpStatus.OK;
  private static readonly highestSuccess = 299;

  private isDone = false;
  private isHandedOver = false;

  // Takes back the headers of the file, or an error would be cached as if it were the file
  private undo: (() => void) | null = null;

  // The client may leave in the context of the server, which has no store of the request
  private readonly runInScope: ReturnType<typeof AsyncLocalStorage.snapshot> | null;

  public constructor(
    private readonly response: BunHttpResponse,
    private readonly path: string,
    private readonly settings: SendFileSettings,
    private readonly callback: BunSendFileCallback | null,
  ) {
    this.runInScope = callback === null ? null : AsyncLocalStorage.snapshot();
  }

  public async send(): Promise<void> {
    try {
      // Before the events: those of the answer that is out would tell of a success
      this.assertUnanswered();
      if (this.callback !== null) this.followResponse();

      this.sendFound(await FileFinder.find(this.path, this.settings));
    } catch (error) {
      this.finish(error);
    }
  }

  /** Sends a file that is known to exist; what goes wrong reaches the callback or the filters. */
  public sendFound(file: FoundFile): void {
    try {
      // Something else may have answered meanwhile
      this.assertUnanswered();

      // "close" does not come twice, and would close no file opened after it
      if (this.response.destroyed) this.finishAborted();
      else this.answer(file);

      this.isHandedOver = true;
    } catch (error) {
      this.finish(error);
    }
  }

  private assertUnanswered(): void {
    if (this.response.headersSent) throw new ResponseAlreadySentError();
  }

  private followResponse(): void {
    this.response
      .once('finish', () => {
        // Something else may have answered before the file was found
        this.finish(this.isHandedOver ? undefined : new ResponseAlreadySentError());
      })
      .once('close', () => {
        this.finishAborted();
      });
  }

  // Nobody is left to answer, so only the callback is told
  private finishAborted(): void {
    if (this.callback !== null) {
      this.finish(Object.assign(new Error('Request aborted'), { code: 'ECONNABORTED' }));
    }
  }

  private answer(file: FoundFile): void {
    const { path, stats } = file;
    const { response } = this;
    const { headers } = response.req;
    const fields = this.describe(path, stats);

    const version: FileVersion = {
      etag: this.readField(fields, HttpHeader.etag),
      lastModified: this.readField(fields, HttpHeader.lastModified),
    };

    // Conditions and ranges are for reading, whatever else answers with a file
    const isRead = HttpMethod.reading.has(response.req.originalMethod);

    if (isRead && FileConditions.areFailed(headers, version)) {
      throw new SendFileError(HttpStatus.PRECONDITION_FAILED, 'The file has changed');
    }

    if (isRead && this.isCacheable() && FileConditions.isFresh(headers, version)) {
      this.answerNotModified(fields);

      return;
    }

    const canSplit = isRead && this.settings.acceptsRanges;
    const part = this.cutPart(stats.size);
    const size = part.end - part.start + 1;
    const range = canSplit ? FileConditions.readRange(headers, version, size) : undefined;

    if (range === null) {
      response.setHeader(HttpHeader.contentRange, `bytes */${size}`);

      throw new SendFileError(
        HttpStatus.REQUESTED_RANGE_NOT_SATISFIABLE,
        'The file has no such part',
      );
    }

    this.setFields(fields);
    this.sendContent(file, part, range);
  }

  // The file may be shorter than what "start" and "end" ask for
  private cutPart(size: number): ByteRange {
    const { start, end } = this.settings.part;
    const first = Math.min(start, size);

    return { start: first, end: Math.max(first, Math.min(end + 1, size)) - 1 };
  }

  // Set only once the file goes out, as an error says nothing about it
  private describe(path: string, stats: Stats): ReadonlyMap<string, HeaderValue> {
    const { headers, acceptsRanges, cacheControl, hasEtag, hasLastModified } = this.settings;
    const fields = new Map<string, HeaderValue>();

    for (const [name, value] of Object.entries(headers)) fields.set(name.toLowerCase(), value);

    const add = (name: string, value: string): void => {
      if (!fields.has(name) && !this.response.hasHeader(name)) fields.set(name, value);
    };

    if (acceptsRanges) add(HttpHeader.acceptRanges, 'bytes');
    if (cacheControl !== null) add(HttpHeader.cacheControl, cacheControl);

    if (hasLastModified) {
      add(HttpHeader.lastModified, new Date(Math.round(stats.mtimeMs)).toUTCString());
    }

    if (hasEtag) add(HttpHeader.etag, SentFile.buildEtag(stats));

    add(HttpHeader.contentType, MediaType.resolve(extname(path).slice(1)));

    return fields;
  }

  // As the "etag" package builds it, so that caches outlive a move from Express
  private static buildEtag({ size, mtimeMs }: Stats): string {
    return `W/"${size.toString(16)}-${Math.round(mtimeMs).toString(16)}"`;
  }

  private readField(fields: ReadonlyMap<string, HeaderValue>, name: string): string {
    return String(fields.get(name) ?? this.response.getHeader(name) ?? '');
  }

  private setFields(fields: ReadonlyMap<string, HeaderValue>): void {
    const { response } = this;
    const { statusCode } = response;
    const restoreHeaders = response.saveHeaders();

    this.undo = (): void => {
      response.statusCode = statusCode;
      restoreHeaders();
    };

    for (const [name, value] of fields) this.response.setHeader(name, value);
  }

  private isCacheable(): boolean {
    const { statusCode } = this.response;

    return statusCode >= SentFile.lowestSuccess && statusCode <= SentFile.highestSuccess;
  }

  private answerNotModified(fields: ReadonlyMap<string, HeaderValue>): void {
    const { response } = this;

    this.setFields(fields);

    for (const name of SentFile.contentHeaders) response.removeHeader(name);

    response.status(HttpStatus.NOT_MODIFIED).end();
  }

  private sendContent(found: FoundFile, part: ByteRange, range: ByteRange | undefined): void {
    const { response } = this;
    const { start, end } = range === undefined ? part : this.pickRange(part, range);

    if (response.forbidsBody()) {
      response.end();
    } else if (response.isWatchedByPart || (range === undefined && this.wouldBunSplit())) {
      this.sendParts(found, { start, end });
    } else {
      const file = Bun.file(found.path);

      // For whoever reads the headers as they leave, such as a log
      if (response.isWrapped()) response.setHeader(HttpHeader.contentLength, end - start + 1);

      response.sendBlob(this.isWhole(range) ? file : file.slice(start, end + 1));
    }
  }

  // Not by the size: the file may have grown since, and Bun would send what came
  private isWhole(range: ByteRange | undefined): boolean {
    const { start, end } = this.settings.part;

    return range === undefined && start === 0 && end === Infinity;
  }

  private pickRange(part: ByteRange, { start, end }: ByteRange): ByteRange {
    const size = part.end - part.start + 1;

    this.response
      .status(HttpStatus.PARTIAL_CONTENT)
      .setHeader(HttpHeader.contentRange, `bytes ${start}-${end}/${size}`);

    return { start: part.start + start, end: part.start + end };
  }

  // Bun looks at the Range of a whole file itself, and knows nothing of our options and ETag
  private wouldBunSplit(): boolean {
    const { headers, webRequest } = this.response.req;

    const sent = webRequest.headers.get(HttpHeader.range);

    // Middleware may have changed it, but Bun goes by the one that was sent
    return (
      sent !== null &&
      (headers[HttpHeader.range] !== sent ||
        !this.settings.acceptsRanges ||
        Boolean(headers[HttpHeader.ifRange]))
    );
  }

  // For libraries that replaced write() to see the parts, such as compression
  private sendParts({ path, isEmbedded }: FoundFile, { start, end }: ByteRange): void {
    const { response } = this;

    response.setHeader(HttpHeader.contentLength, end - start + 1);

    if (response.isHead() || end < start) {
      response.end();

      return;
    }

    if (isEmbedded) {
      response.end(EmbeddedFile.read(path, start, end));

      return;
    }

    const source = createReadStream(path, { start, end });

    source.once('error', (error) => {
      // Half a file must not look complete
      if (response.headersSent) response.cutOff();
      else this.finish(error);
    });

    // First, as pipe() ends the answer there: the file may have become shorter
    source.once('end', () => {
      if (source.bytesRead <= end - start) response.cutOff();
    });

    response.once('close', () => {
      source.destroy();
    });

    source.pipe(response);
  }

  // Called once: by the end of the answer, or by what went wrong before
  private finish(error?: unknown): void {
    if (this.isDone) return;

    this.isDone = true;

    if (error !== undefined && !this.response.headersSent) this.undo?.();

    const { callback } = this;

    if (callback !== null) this.runInScope?.(() => void this.runCallback(callback, error));
    else if (error !== undefined) this.report(error);
  }

  private async runCallback(callback: BunSendFileCallback, error: unknown): Promise<void> {
    try {
      await (error instanceof Error ? callback(error) : callback());
    } catch (failure) {
      this.report(failure);
    }
  }

  // The handler has returned, so nothing else would bring it to the exception filters
  private report(error: unknown): void {
    const { response } = this;

    if (!SentFile.failed.has(response)) {
      SentFile.failed.add(response);
      response.req.reportError(error);

      return;
    }

    if (response.headersSent) return;

    response.sendStatus(
      error instanceof SendFileError ? error.statusCode : HttpStatus.INTERNAL_SERVER_ERROR,
    );
  }
}
