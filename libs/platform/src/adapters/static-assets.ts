import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

import { HttpStatus, Logger } from '@nestjs/common';

import { InvalidAdapterOptionError } from '../errors/invalid-adapter-option.error.ts';
import { SendFileError } from '../errors/send-file.error.ts';
import { PathDecoder } from '../router/path-decoder.ts';
import { RequestTarget } from '../router/request-target.ts';
import type { FoundFile } from '../types/found-file.ts';
import type { NextFunction } from '../types/route.ts';
import type { SendFileSettings } from '../types/send-file.ts';
import type { BunStaticAssetsOptions } from '../types/static-assets.ts';
import type { BunHttpRequest } from './bun-http-request.ts';
import type { BunHttpResponse } from './bun-http-response.ts';
import { SentFile } from './sent-file.ts';
import { FileFinder } from './utils/file-finder.ts';
import { FileOptions } from './utils/file-options.ts';
import { HttpErrors } from './utils/http-errors.ts';
import { HttpHeader } from './utils/http-header.ts';
import { HttpMethod } from './utils/http-method.ts';
import { MediaType } from './utils/media-type.ts';
import { OptionNames } from './utils/option-names.ts';
import { RedirectUrl } from './utils/redirect-url.ts';

type SetHeadersArguments = Parameters<NonNullable<BunStaticAssetsOptions['setHeaders']>>;

/**
 * Middleware that serves the files of a folder, as `serve-static` does.
 *
 * Why not Bun's own folder routes: they come before Nest, and show files that start with a dot.
 */
export class StaticAssets {
  private static readonly owner = 'useStaticAssets()';

  private static readonly names = new OptionNames<BunStaticAssetsOptions>(
    StaticAssets.owner,
    {
      prefix: true,
      fallthrough: true,
      redirect: true,
      setHeaders: true,
      dotfiles: true,
      maxAge: true,
      immutable: true,
      cacheControl: true,
      lastModified: true,
      etag: true,
      acceptRanges: true,
      index: true,
      extensions: true,
      start: true,
      end: true,
    },
    { headers: 'use "setHeaders"', root: 'give the folder first' },
  );

  private static readonly folderEnd = '/';

  private static readonly hiddenSeparator = /\\|%2f/i;

  // More than one at the start would name another host
  private static readonly leadingSlashes = /^\/{2,}/;

  private readonly settings: SendFileSettings;
  private readonly fallsThrough: boolean;
  private readonly redirects: boolean;
  private readonly setHeaders: ((...args: SetHeadersArguments) => unknown) | undefined;
  private readonly logger = new Logger(StaticAssets.name);

  public constructor(folder: string, options: BunStaticAssetsOptions) {
    StaticAssets.names.assertKnown(options);

    const { prefix: _prefix, fallthrough, redirect, setHeaders: hook, ...fileOptions } = options;

    if (typeof folder !== 'string' || folder === '') {
      throw new InvalidAdapterOptionError('path', folder, 'a folder or a file', StaticAssets.owner);
    }

    if (hook !== undefined && typeof hook !== 'function') {
      throw new InvalidAdapterOptionError('setHeaders', hook, 'a function', StaticAssets.owner);
    }

    this.settings = FileOptions.read({ ...fileOptions, root: folder });

    // Whatever else configuration gives leaves them on, as in serve-static
    this.fallsThrough = fallthrough !== false;
    this.redirects = redirect !== false;
    this.setHeaders = hook;
    this.warnOfMissing(folder);
  }

  // No error, as the application may still create it
  private warnOfMissing(folder: string): void {
    if (existsSync(folder)) return;

    this.logger.warn(
      `"${resolve(folder)}" of ${StaticAssets.owner} does not exist; check the path, which starts from the working directory. Its files are answered with a 404 until it is there.`,
    );
  }

  /** The promise is for what goes wrong: the caller takes it to the exception filters. */
  public handle(
    request: BunHttpRequest,
    response: BunHttpResponse,
    next: NextFunction,
  ): Promise<void> | undefined {
    if (HttpMethod.reading.has(request.method)) return this.serve(request, response, next);

    if (this.fallsThrough) {
      next();
    } else {
      response.status(HttpStatus.METHOD_NOT_ALLOWED).setHeader(HttpHeader.allow, 'GET, HEAD').end();
    }

    return undefined;
  }

  private async serve(
    request: BunHttpRequest,
    response: BunHttpResponse,
    next: NextFunction,
  ): Promise<void> {
    let path = '';
    let file: FoundFile;

    try {
      path = StaticAssets.readPath(request);

      if (!StaticAssets.isCanonical(path)) {
        next();

        return;
      }

      file = await FileFinder.find(PathDecoder.decodeEscaped(path), this.settings);
    } catch (error) {
      this.answerMissing(error, path, request, next);

      return;
    }

    this.callSetHeaders(response, file);

    // Exception filters see the whole URL, also of a range the file does not have
    request.mountAt(0);
    new SentFile(response, file.path, this.settings, null).sendFound(file);
  }

  private callSetHeaders(response: BunHttpResponse, { path, stats }: FoundFile): void {
    if (this.setHeaders === undefined) return;

    const restoreHeaders = response.saveHeaders();

    try {
      const result = this.setHeaders(response, path, stats);

      // The file does not wait for it, so a failure can only be logged
      if (result instanceof Promise) void this.logFailure(result);
    } catch (error) {
      // An error must not be cached as if it were the file
      restoreHeaders();

      throw error;
    }
  }

  private async logFailure(result: Promise<unknown>): Promise<void> {
    try {
      await result;
    } catch (error) {
      this.logger.error(error);
    }
  }

  // The mount path itself, without a final "/", is the folder and not what is in it
  private static readPath(request: BunHttpRequest): string {
    const path = RequestTarget.cutQuery(request.url);
    const sent = RequestTarget.cutQuery(request.originalUrl);
    const isMount = path === StaticAssets.folderEnd && !sent.endsWith(StaticAssets.folderEnd);

    return isMount ? '' : PathDecoder.decodeKeepingReserved(path);
  }

  // Middleware sees "/private%2Fa.txt" as one segment, so a guard of "/private" would not run
  private static isCanonical(path: string): boolean {
    const segments = path.split('/').slice(1);

    // The last one is empty for a folder
    return (
      !StaticAssets.hiddenSeparator.test(path) &&
      segments.every((segment, index) =>
        segment === '' ? index === segments.length - 1 : segment !== '.' && segment !== '..',
      )
    );
  }

  private answerMissing(
    error: unknown,
    path: string,
    request: BunHttpRequest,
    next: NextFunction,
  ): void {
    const isFolder = SendFileError.isDirectory(error);

    if (isFolder && this.redirects && !path.endsWith(StaticAssets.folderEnd)) {
      StaticAssets.redirectToFolder(request);
    } else if (this.fallsThrough && !StaticAssets.isServerError(error)) {
      next();
    } else {
      next(error);
    }
  }

  // A path that cannot be decoded, or leads out of the folder, is only no file of ours
  private static isServerError(error: unknown): boolean {
    const status: number = error instanceof SendFileError ? error.statusCode : 0;

    return status >= HttpErrors.lowestServerError;
  }

  private static redirectToFolder({ originalUrl, res }: BunHttpRequest): void {
    // Something else may have answered while the disk was read
    if (res.headersSent) {
      res.expectEnd();

      return;
    }

    const [path = '', ...query] = originalUrl.split('?');
    const folder = `${path}/`.replace(StaticAssets.leadingSlashes, '/');
    const location = RedirectUrl.encode([folder, ...query].join('?'));

    res
      .status(HttpStatus.MOVED_PERMANENTLY)
      .setHeader(HttpHeader.location, location)
      .setHeader(HttpHeader.contentType, MediaType.plainText)
      .setHeader(HttpHeader.contentTypeOptions, 'nosniff')
      .end(`Redirecting to ${location}`);
  }
}
