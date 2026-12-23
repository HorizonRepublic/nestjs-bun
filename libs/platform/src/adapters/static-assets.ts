import { extname } from 'node:path';

import { HttpStatus, Logger } from '@nestjs/common';

import { InvalidAdapterOptionError } from '../errors/invalid-adapter-option.error.ts';
import { SendFileError } from '../errors/send-file.error.ts';
import { PathDecoder } from '../router/path-decoder.ts';
import type { FoundFile } from '../types/found-file.ts';
import type { HeaderValue } from '../types/response.ts';
import type { NextFunction } from '../types/route.ts';
import type { SendFileSettings } from '../types/send-file.ts';
import type { StaticAssetsOptions } from '../types/static-assets.ts';
import type { BunHttpRequest } from './bun-http-request.ts';
import type { BunHttpResponse } from './bun-http-response.ts';
import { SentFile } from './sent-file.ts';
import { FileFinder } from './utils/file-finder.ts';
import { FileOptions } from './utils/file-options.ts';
import { HttpHeader } from './utils/http-header.ts';
import { MediaType } from './utils/media-type.ts';
import { RedirectUrl } from './utils/redirect-url.ts';

type SetHeadersArguments = Parameters<NonNullable<StaticAssetsOptions['setHeaders']>>;

/**
 * Middleware that serves the files of a folder, as `serve-static` does.
 *
 * Why not Bun's own folder routes: they come before Nest, and show files that start with a dot.
 */
export class StaticAssets {
  private static readonly methods: ReadonlySet<string> = new Set(['GET', 'HEAD']);
  private static readonly folderEnd = '/';
  private static readonly directoryCode = 'EISDIR';
  private static readonly missingCode = 'ENOENT';

  private static readonly lowestServerError: number = HttpStatus.INTERNAL_SERVER_ERROR;

  private static readonly hiddenSeparator = /\\|%2f/i;

  // More than one at the start would name another host
  private static readonly leadingSlashes = /^\/{2,}/;

  private readonly settings: SendFileSettings;
  private readonly extensions: readonly string[];
  private readonly fallsThrough: boolean;
  private readonly redirects: boolean;
  private readonly setHeaders: ((...args: SetHeadersArguments) => unknown) | undefined;
  private readonly logger = new Logger(StaticAssets.name);

  public constructor(folder: string, options: StaticAssetsOptions) {
    const {
      prefix: _prefix,
      extensions = [],
      fallthrough = true,
      redirect = true,
      setHeaders: hook,
      ...fileOptions
    } = options;

    if (typeof folder !== 'string' || folder === '') {
      throw new InvalidAdapterOptionError('path', folder, 'the folder of the static assets');
    }

    if (hook !== undefined && typeof hook !== 'function') {
      throw new InvalidAdapterOptionError('setHeaders', hook, 'a function');
    }

    this.settings = FileOptions.read({ ...fileOptions, root: folder });
    this.extensions = StaticAssets.readExtensions(extensions);
    this.fallsThrough = fallthrough;
    this.redirects = redirect;
    this.setHeaders = hook;
  }

  // One name without a list works too, as in serve-static
  private static readExtensions(extensions: unknown): readonly string[] {
    const names: readonly unknown[] = extensions === false ? [] : [extensions].flat();

    if (names.every((name) => typeof name === 'string')) return names;

    throw new InvalidAdapterOptionError('extensions', extensions, 'a list of names, or false');
  }

  /** The promise is for what goes wrong: the caller takes it to the exception filters. */
  public handle(
    request: BunHttpRequest,
    response: BunHttpResponse,
    next: NextFunction,
  ): Promise<void> | undefined {
    if (StaticAssets.methods.has(request.method)) return this.serve(request, response, next);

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

      file = await this.find(PathDecoder.decodeEscaped(path));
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

    const before = response
      .getHeaderNames()
      .map((name) => [name, response.getHeader(name)] as const);

    try {
      const result = this.setHeaders(response, path, stats);

      // The file does not wait for it, so a failure can only be logged
      if (result instanceof Promise) void this.logFailure(result);
    } catch (error) {
      // An error must not be cached as if it were the file
      StaticAssets.restoreHeaders(response, before);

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

  private static restoreHeaders(
    response: BunHttpResponse,
    before: readonly (readonly [string, HeaderValue | undefined])[],
  ): void {
    if (response.headersSent) return;

    for (const name of response.getHeaderNames()) response.removeHeader(name);

    for (const [name, value] of before) {
      if (value !== undefined) response.setHeader(name, value);
    }
  }

  // The mount path itself, without a final "/", is the folder and not what is in it
  private static readPath(request: BunHttpRequest): string {
    const [path = ''] = request.url.split('?', 1);
    const [sent = ''] = request.originalUrl.split('?', 1);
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

  private async find(path: string): Promise<FoundFile> {
    try {
      return await FileFinder.find(path, this.settings);
    } catch (error) {
      const isMissing = error instanceof SendFileError && error.code === StaticAssets.missingCode;

      const canExtend = isMissing && extname(path) === '' && !path.endsWith('/');

      if (!canExtend || this.extensions.length === 0) throw error;

      return this.findExtended(path, this.extensions, error);
    }
  }

  private async findExtended(
    path: string,
    [extension, ...others]: readonly string[],
    missing: unknown,
  ): Promise<FoundFile> {
    if (extension === undefined) throw missing;

    try {
      return await FileFinder.find(`${path}.${extension}`, this.settings);
    } catch (error) {
      return this.findExtended(path, others, error);
    }
  }

  private answerMissing(
    error: unknown,
    path: string,
    request: BunHttpRequest,
    next: NextFunction,
  ): void {
    const isFolder = error instanceof SendFileError && error.code === StaticAssets.directoryCode;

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

    return status >= StaticAssets.lowestServerError;
  }

  private static redirectToFolder({ originalUrl, res }: BunHttpRequest): void {
    // Something else may have answered while the disk was read
    if (res.headersSent) return;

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
