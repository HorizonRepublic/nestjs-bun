import { createReadStream } from 'node:fs';
import type { Stats } from 'node:fs';
import { extname, sep } from 'node:path';

import { HttpStatus } from '@nestjs/common';

import { ResponseAlreadySentError } from '../errors/response-already-sent.error.ts';
import { SendFileError } from '../errors/send-file.error.ts';
import type { HeaderValue } from '../types/response.ts';
import type {
  ByteRange,
  FileVersion,
  SendFileCallback,
  SendFileSettings,
} from '../types/send-file.ts';
import type { BunHttpResponse } from './bun-http-response.ts';
import { FileAccess } from './utils/file-access.ts';
import { FileConditions } from './utils/file-conditions.ts';
import { FilePath } from './utils/file-path.ts';
import { HttpHeader } from './utils/http-header.ts';
import { MediaType } from './utils/media-type.ts';

/** A file with what `stat()` tells about it. */
interface FoundFile {
  readonly path: string;
  readonly stats: Stats;
}

/**
 * What `response.sendFile()` starts: finds the file, answers conditions and ranges.
 *
 * Why not Bun alone: it reads the file and tells its length, but knows neither ETag nor 304.
 */
export class SentFile {
  private static readonly headMethod = 'HEAD';
  private static readonly readMethods: ReadonlySet<string> = new Set(['GET', 'HEAD']);
  private static readonly missing: ReadonlySet<unknown> = new Set([
    'ENOENT',
    'ENOTDIR',
    'ENAMETOOLONG',
  ]);

  // An exception filter may send a file itself, whose failure must not call it for ever
  private static readonly failed = new WeakSet<BunHttpResponse>();

  private static readonly contentHeaders: readonly string[] = [
    HttpHeader.contentEncoding,
    HttpHeader.contentLanguage,
    HttpHeader.contentLength,
    HttpHeader.contentRange,
    HttpHeader.contentType,
  ];

  private static readonly lowestSuccess = 200;
  private static readonly highestSuccess = 299;

  private isDone = false;
  private isHandedOver = false;

  // Takes back the headers of the file, or an error would be cached as if it were the file
  private undo: (() => void) | null = null;

  public constructor(
    private readonly response: BunHttpResponse,
    private readonly path: string,
    private readonly settings: SendFileSettings,
    private readonly callback: SendFileCallback | null,
  ) {}

  public async send(): Promise<void> {
    try {
      // Before the events: those of the answer that is out would tell of a success
      this.assertUnanswered();
      if (this.callback !== null) this.followResponse();

      const file = await this.find();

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

  private async find(): Promise<FoundFile> {
    const path = FilePath.resolve(this.path, this.settings);

    if (!this.path.endsWith(sep) || this.settings.index.length === 0) return SentFile.inspect(path);

    return SentFile.findFirst(
      this.settings.index.map((name) => FilePath.resolve(`${this.path}${name}`, this.settings)),
    );
  }

  private static async findFirst([path = '', ...others]: readonly string[]): Promise<FoundFile> {
    try {
      return await SentFile.inspect(path);
    } catch (error) {
      if (others.length === 0) throw error;

      return SentFile.findFirst(others);
    }
  }

  private static async inspect(path: string): Promise<FoundFile> {
    const stats = await SentFile.readStats(path);

    if (stats.isDirectory()) {
      throw new SendFileError(HttpStatus.NOT_FOUND, 'The file to send is a directory', 'EISDIR');
    }

    // A pipe or a device may never end
    if (!stats.isFile()) {
      throw new SendFileError(HttpStatus.NOT_FOUND, 'The file to send is no plain file');
    }

    return { path, stats };
  }

  private static async readStats(path: string): Promise<Stats> {
    try {
      const stats = await Bun.file(path).stat();

      await FileAccess.assertReadable(path, stats);

      return stats;
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? String(error.code) : undefined;

      throw SentFile.missing.has(code)
        ? new SendFileError(HttpStatus.NOT_FOUND, 'The file to send does not exist', code, error)
        : new SendFileError(
            HttpStatus.INTERNAL_SERVER_ERROR,
            'The file to send cannot be read',
            code,
            error,
          );
    }
  }

  private answer({ path, stats }: FoundFile): void {
    const { response } = this;
    const { headers } = response.req;
    const fields = this.describe(path, stats);

    const version: FileVersion = {
      etag: this.readField(fields, HttpHeader.etag),
      lastModified: this.readField(fields, HttpHeader.lastModified),
    };

    // Conditions and ranges are for reading, whatever else answers with a file
    const isRead = SentFile.readMethods.has(response.req.originalMethod);

    if (isRead && FileConditions.areFailed(headers, version)) {
      throw new SendFileError(HttpStatus.PRECONDITION_FAILED, 'The file has changed');
    }

    if (isRead && this.isCacheable() && FileConditions.isFresh(headers, version)) {
      this.answerNotModified(fields);

      return;
    }

    const canSplit = isRead && this.settings.acceptsRanges;
    const range = canSplit ? FileConditions.readRange(headers, version, stats.size) : undefined;

    if (range === null) {
      response.setHeader(HttpHeader.contentRange, `bytes */${stats.size}`);

      throw new SendFileError(
        HttpStatus.REQUESTED_RANGE_NOT_SATISFIABLE,
        'The file has no such part',
      );
    }

    this.setFields(fields);
    this.sendContent(path, stats.size, range);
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
    const names = [...fields.keys(), HttpHeader.contentLength, HttpHeader.contentRange];
    const before = names.map((name) => [name, response.getHeader(name)] as const);

    this.undo = (): void => {
      response.statusCode = statusCode;

      for (const [name, value] of before) {
        if (value === undefined) response.removeHeader(name);
        else response.setHeader(name, value);
      }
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

  private sendContent(path: string, size: number, range: ByteRange | undefined): void {
    const { response } = this;
    const { start, end } = range ?? { start: 0, end: size - 1 };

    if (range !== undefined) {
      response
        .status(HttpStatus.PARTIAL_CONTENT)
        .setHeader(HttpHeader.contentRange, `bytes ${start}-${end}/${size}`);
    }

    if (response.forbidsBody()) {
      response.end();
    } else if (response.isReplaced || (range === undefined && this.wouldBunSplit())) {
      this.sendParts(path, { start, end });
    } else {
      const file = Bun.file(path);

      response.sendBlob(range === undefined ? file : file.slice(start, end + 1));
    }
  }

  // Bun looks at the Range of a whole file itself, and knows nothing of our options and ETag
  private wouldBunSplit(): boolean {
    const { headers } = this.response.req;

    return (
      Boolean(headers['range']) && (!this.settings.acceptsRanges || Boolean(headers['if-range']))
    );
  }

  // For libraries that replaced a method to see the parts, such as compression
  private sendParts(path: string, { start, end }: ByteRange): void {
    const { response } = this;

    response.setHeader(HttpHeader.contentLength, end - start + 1);

    if (response.req.originalMethod === SentFile.headMethod || end < start) {
      response.end();

      return;
    }

    const source = createReadStream(path, { start, end });

    source.once('error', (error) => {
      // Half a file must not look complete
      if (response.headersSent) response.destroy();
      else this.finish(error);
    });

    // First, as pipe() ends the answer there: the file may have become shorter
    source.once('end', () => {
      if (source.bytesRead <= end - start) response.destroy();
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

    if (this.callback !== null) void this.runCallback(this.callback, error);
    else if (error !== undefined) this.report(error);
  }

  private async runCallback(callback: SendFileCallback, error: unknown): Promise<void> {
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
