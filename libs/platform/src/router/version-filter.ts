import { VERSION_NEUTRAL, VersioningType } from '@nestjs/common';
import type { VersioningOptions } from '@nestjs/common';
import type { VersionValue } from '@nestjs/common/internal';

import type { BunHttpRequest } from '../adapters/bun-http-request.ts';
import { HttpHeader } from '../adapters/utils/http-header.ts';
import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import type { RouteHandler } from '../types/route.ts';

/** What a client asks for; nothing when it names no version. */
type RequestedVersion = string | readonly string[] | undefined;

/** Lets a route answer only for its versions; a request for another goes on to the next route. */
export abstract class VersionFilter {
  // Pieces of an Accept header; a separator inside quotes is part of a value
  private static readonly acceptParts = /(?:"(?:\\[^]|[^"\\])*"?|[^",;])+|[,;]/g;
  private static readonly parameterStart = ';';
  private static readonly rangeStart = ',';
  private static readonly quote = '"';
  private static readonly escaped = /\\([^])/g;

  public static wrap(
    handler: RouteHandler,
    version: VersionValue,
    options: VersioningOptions,
  ): RouteHandler {
    // A version in the URL is part of the path
    if (version === VERSION_NEUTRAL || options.type === VersioningType.URI) return handler;

    const versions = new Set<unknown>([version].flat());
    const read = VersionFilter.buildReader(options);

    return (request, response, next) => {
      if (VersionFilter.accepts(versions, read(request))) return handler(request, response, next);

      next();

      return undefined;
    };
  }

  private static accepts(versions: ReadonlySet<unknown>, requested: RequestedVersion): boolean {
    if (typeof requested === 'string') return versions.has(requested);
    if (requested === undefined) return versions.has(VERSION_NEUTRAL);
    if (!Array.isArray(requested)) return false;
    if (requested.length === 0) return versions.has(VERSION_NEUTRAL);

    return requested.some((version) => versions.has(version));
  }

  private static buildReader(
    options: VersioningOptions,
  ): (request: BunHttpRequest) => RequestedVersion {
    switch (options.type) {
      case VersioningType.HEADER: {
        const name = options.header.toLowerCase();

        return (request) => request.readHeader(name);
      }
      case VersioningType.MEDIA_TYPE:
        return (request) =>
          VersionFilter.readMediaType(request.readHeader(HttpHeader.accept), options.key);
      case VersioningType.CUSTOM:
        return options.extractor;
      case VersioningType.URI:
      default:
        throw new UnsupportedFeatureError('This type of versioning');
    }
  }

  /** The version of the first parameter that starts with the key: "2" of "text/html;v=2". */
  private static readMediaType(accept: string | undefined, key: string): string | undefined {
    let isParameter = false;

    for (const [part] of (accept ?? '').matchAll(VersionFilter.acceptParts)) {
      const text = part.trim();

      if (part === VersionFilter.rangeStart) isParameter = false;
      else if (part === VersionFilter.parameterStart) isParameter = true;
      else if (isParameter && text.startsWith(key)) {
        return VersionFilter.unquote(text.slice(key.length));
      }
    }

    return undefined;
  }

  private static unquote(value: string): string {
    const { quote } = VersionFilter;

    return value.startsWith(quote) && value.endsWith(quote)
      ? value.slice(1, -1).replace(VersionFilter.escaped, '$1')
      : value;
  }
}
