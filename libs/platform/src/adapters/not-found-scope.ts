import { HttpStatus } from '@nestjs/common';

import { PathMatcher } from '../router/path-matcher.ts';
import type { BunHttpRequest } from './bun-http-request.ts';
import { HttpHeader } from './utils/http-header.ts';
import { MediaType } from './utils/media-type.ts';
import { RedirectUrl } from './utils/redirect-url.ts';

/**
 * The paths below the global prefix, whose 404 goes through Nest's exception filters.
 *
 * Why: as on Nest's other adapters, any other path is not of the application.
 */
export class NotFoundScope {
  private static readonly finalSlashes = /\/+$/;

  private readonly matchers: readonly PathMatcher[];

  private constructor(prefix: string, excludedPaths: readonly string[]) {
    this.matchers = [
      new PathMatcher([prefix], true),
      ...excludedPaths.map((path) => new PathMatcher([path], false)),
    ];
  }

  /** Null without a prefix, as every path is of the application then. */
  public static create(
    prefix: string | undefined,
    excludedPaths: readonly string[],
  ): NotFoundScope | null {
    const path = (prefix ?? '').replace(NotFoundScope.finalSlashes, '');

    return path === '' ? null : new NotFoundScope(path, excludedPaths);
  }

  public covers(path: string): boolean {
    return this.matchers.some((matcher) => matcher.match(path) !== null);
  }

  /** Shows the path as it was sent, and lets no browser take it for a page. */
  public static answerOutside(request: BunHttpRequest): void {
    const path = request.target.split('?', 1).join('');

    request.res
      .status(HttpStatus.NOT_FOUND)
      .setHeader(HttpHeader.contentType, MediaType.plainText)
      .setHeader(HttpHeader.contentSecurityPolicy, "default-src 'none'")
      .setHeader(HttpHeader.contentTypeOptions, 'nosniff')
      .end(`Cannot ${request.method} ${RedirectUrl.encode(path)}`);
  }
}
