import { AsyncLocalStorage } from 'node:async_hooks';
import type { Readable } from 'node:stream';
import { Transform } from 'node:stream';

import type { StreamableFile } from '@nestjs/common';
import { Logger } from '@nestjs/common';

import { InvalidChunkError } from '../errors/invalid-chunk.error.ts';
import { StreamClosedError } from '../errors/stream-closed.error.ts';
import type { FileErrorResponse, FileStream } from '../types/response.ts';
import type { BunHttpResponse } from './bun-http-response.ts';
import { FileSource } from './utils/file-source.ts';
import { HttpHeader } from './utils/http-header.ts';
import { MediaType } from './utils/media-type.ts';

/** Sends a StreamableFile, which is also what Nest makes of a generator or a web stream. */
export class FileReply {
  private static readonly logger = new Logger(FileReply.name);

  private readonly source: Readable;

  public constructor(
    private readonly file: StreamableFile,
    private readonly response: BunHttpResponse,
  ) {
    this.source = file.getStream();
  }

  public send(): void {
    const { source, response } = this;

    if (this.isTooLate()) {
      this.release();

      return;
    }

    if (!this.begin()) return;

    // Asked first: following the source adds listeners
    const isFile = FileSource.isUntouched(source);

    this.followSource();

    // A head that is out has no length, and libraries that replaced write() want to see the parts
    if (response.isWatchedByPart || response.headersSent) this.sendParts();
    else if (this.isBuffered() && !response.isWrapped()) response.end(source.read());
    else if (isFile) void this.sendFile(source);
    else this.sendParts();
  }

  // False when nothing of the source is sent. Here an exception filter can still answer an error,
  // but nobody would close the source
  private begin(): boolean {
    const { source, response } = this;

    try {
      response.assertStatus();

      // One that failed before emits nothing more
      if (source.destroyed && !source.readableEnded) {
        this.fail(source.errored ?? new StreamClosedError());

        return false;
      }

      if (response.forbidsBody()) {
        response.end();
        source.destroy();

        return false;
      }

      this.setHeaders();

      return true;
    } catch (error) {
      this.release();

      throw error;
    }
  }

  private release(): void {
    this.source.on('error', () => undefined).destroy();
  }

  // The client has left, or has its answer from elsewhere, such as middleware with a time limit:
  // the "close" that would release the source may have come before
  private isTooLate(): boolean {
    const { closed, destroyed, writableEnded } = this.response;

    return closed || destroyed || writableEnded;
  }

  // Such as a StreamableFile made of bytes: sent whole, it keeps its length
  private isBuffered(): boolean {
    const { source } = this;

    return (
      !source.readableObjectMode &&
      source.readableEncoding === null &&
      source.readableLength > 0 &&
      source.readableLength === this.file.getHeaders().length
    );
  }

  private setHeaders(): void {
    // It goes on after a first part: what else it could tell comes too late
    if (this.response.headersSent && this.response.hasHeader(HttpHeader.contentType)) return;

    const { type, disposition, length } = this.file.getHeaders();

    this.setHeader(HttpHeader.contentType, type);
    this.setHeader(HttpHeader.contentDisposition, disposition);
    this.setHeader(HttpHeader.contentLength, length);
  }

  private setHeader(name: string, value: string | string[] | number | undefined): void {
    if (value === undefined || this.response.hasHeader(name)) return;

    this.response.setHeader(name, Array.isArray(value) ? value.join() : value);
  }

  private followSource(): void {
    const { source, response } = this;

    source.once('error', (error) => {
      this.fail(error);
    });

    // Closed early without an error, it would leave the client waiting, unless that has left first
    source.once('close', () => {
      const isAwaited = !response.writableEnded && !response.destroyed;

      if (isAwaited && !source.readableEnded && !source.errored) {
        this.fail(new StreamClosedError());
      }
    });

    // Bun tells that a client has left in no context, but the source may clean up by its store
    const runInScope = AsyncLocalStorage.snapshot();

    // pipe() leaves the source open when the client leaves
    response.once('close', () => {
      if (!source.readableEnded) runInScope(() => source.destroy());
    });
  }

  private async sendFile(source: FileStream): Promise<void> {
    const guard = this.guard(source);
    const file = await FileSource.open(source);

    guard.release();

    // It failed or its client left while we looked
    if (guard.isRead() || source.destroyed) return;

    this.attempt(() => {
      const isOwn = file === null || !FileSource.givesFile(source);

      if (isOwn || this.response.headersSent || this.isUnsplit()) this.sendParts();
      else this.response.sendBlob(file);
    });
  }

  private attempt(send: () => void): void {
    try {
      send();
    } catch (failure) {
      this.giveUp(failure);
    }
  }

  // Somebody else may begin to read it while its file is looked for. Then the client gets its parts,
  // from before the first one flows, as Bun would find the file where they have got to
  private guard(source: Readable): { isRead(): boolean; release(): void } {
    let isRead = false;

    const release = (): void => {
      source.off('newListener', notice).off('resume', share);
    };

    const share = (): void => {
      if (isRead) return;

      isRead = true;
      release();

      this.attempt(() => {
        this.sendParts();
      });
    };

    const notice = (event: string | symbol): void => {
      if (FileSource.readingEvents.has(event)) share();
    };

    source.on('newListener', notice).on('resume', share);

    return { isRead: () => isRead, release };
  }

  // Bun answers a Range by itself, also one that the application does not want
  private isUnsplit(): boolean {
    const { response } = this;
    const { headers, webRequest } = response.req;

    const sent = webRequest.headers.get(HttpHeader.range);

    return (
      sent !== null &&
      (headers[HttpHeader.range] !== sent || response.getHeader(HttpHeader.acceptRanges) === 'none')
    );
  }

  private sendParts(): void {
    const { source, response } = this;

    if (!response.isHead()) {
      (source.readableObjectMode ? FileReply.checkParts(source) : source).pipe(response);

      return;
    }

    // Nothing is read for HEAD, but a file that cannot be opened is still an error
    const end = (): void => {
      response.end();
    };

    if (source.readableEnded) end();
    else source.once('readable', end).once('end', end);
  }

  // A response cannot write other values, and would throw where nothing catches it
  private static checkParts(source: Readable): Readable {
    const checked = new Transform({
      objectMode: true,
      highWaterMark: 1,
      transform: (part: unknown, _encoding, callback): void => {
        callback(null, part);
      },
    });

    source.on('data', (part: unknown) => {
      if (typeof part === 'string' || part instanceof Uint8Array) return;

      checked.destroy();
      source.destroy(new InvalidChunkError(typeof part));
    });

    return source.pipe(checked);
  }

  // The error handler of the application answers
  private fail(error: Error): void {
    void this.runErrorHandler(error);
  }

  private async runErrorHandler(error: Error): Promise<void> {
    try {
      // Typed as returning nothing, but the one of an application may be async
      const handle: (error: Error, response: FileErrorResponse) => unknown = this.file.errorHandler;

      await handle(error, this.createHandlerResponse());
    } catch (failure) {
      this.giveUp(failure);
    }
  }

  // Nothing would catch it here, and the client would wait forever
  private giveUp(failure: unknown): void {
    FileReply.logger.error(failure);

    if (!this.response.writableEnded) this.response.destroy();
  }

  private createHandlerResponse(): FileErrorResponse {
    const { response } = this;

    return {
      get destroyed(): boolean {
        return response.destroyed;
      },
      get headersSent(): boolean {
        return response.headersSent;
      },
      get statusCode(): number {
        return response.statusCode;
      },
      set statusCode(statusCode: number) {
        response.statusCode = statusCode;
      },
      send: (body: string): void => {
        // In place of the headers of the file
        response.removeHeader(HttpHeader.contentLength);
        response.setHeader(HttpHeader.contentType, MediaType.plainText).send(body);
      },
      end: (): void => {
        response.end();
      },
      destroy: (error?: Error): void => {
        response.destroy(error);
      },
    };
  }
}
