import type { BunHttpHeaders } from '../../types/request.ts';
import type { ByteRange, FileVersion } from '../../types/send-file.ts';
import { HttpHeader } from './http-header.ts';

/** What a client asks about a file it knows: a newer one only, or a part of it (RFC 9110). */
export abstract class FileConditions {
  private static readonly anyVersion = '*';
  private static readonly weakPrefix = /^W\//;
  private static readonly noCache = /(?:^|,)\s*no-cache\s*(?:,|$)/;

  // Read as loosely as Bun does
  private static readonly bytesUnit = /^\s*bytes\s*=/i;

  // Trimmed before: spaces that two parts of it could take would cost ever more time
  private static readonly oneRange = /^(\d*)\s*-\s*(\d*)$/;

  /** The client wanted another version than the one there is now. */
  public static areFailed(headers: BunHttpHeaders, version: FileVersion): boolean {
    const match = headers['if-match'];

    if (match) return !FileConditions.isListed(match, version.etag);

    // False without either date, too
    return Date.parse(version.lastModified) > Date.parse(headers['if-unmodified-since'] ?? '');
  }

  /** The client has this version already. */
  public static isFresh(headers: BunHttpHeaders, version: FileVersion): boolean {
    if (FileConditions.noCache.test(headers[HttpHeader.cacheControl] ?? '')) return false;

    const match = headers['if-none-match'];

    if (match) return FileConditions.isListed(match, version.etag);

    return Date.parse(version.lastModified) <= Date.parse(headers['if-modified-since'] ?? '');
  }

  // Weak tags count everywhere, as with the "send" package: those of files are never strong
  private static isListed(list: string, etag: string): boolean {
    if (list.trim() === FileConditions.anyVersion) return true;
    if (etag === '') return false;

    const plain = etag.replace(FileConditions.weakPrefix, '');

    return list
      .split(',')
      .some((one) => one.trim().replace(FileConditions.weakPrefix, '') === plain);
  }

  /** Undefined for the whole file, null when it has no such part. */
  public static readRange(
    headers: BunHttpHeaders,
    version: FileVersion,
    size: number,
  ): ByteRange | null | undefined {
    // A part of another version would not fit to what the client has
    return FileConditions.isSameVersion(headers[HttpHeader.ifRange], version)
      ? FileConditions.parseRange(headers[HttpHeader.range] ?? '', size)
      : undefined;
  }

  // Several that touch are one, as in Express; for others, a whole file is a valid answer
  private static parseRange(header: string, size: number): ByteRange | null | undefined {
    if (!FileConditions.bytesUnit.test(header)) return undefined;

    const ranges = header
      .replace(FileConditions.bytesUnit, '')
      .split(',')
      .map((text) => FileConditions.parseOne(text, size));

    if (ranges.includes(undefined)) return undefined;

    const [first, ...others] = ranges
      .filter((range) => range !== undefined && range !== null)
      .toSorted((left, right) => left.start - right.start);

    if (first === undefined) return null;

    let { end } = first;

    for (const range of others) {
      if (range.start > end + 1) return undefined;

      end = Math.max(end, range.end);
    }

    return { start: first.start, end };
  }

  // One that runs backwards is refused too, as Bun does with some of them
  private static parseOne(text: string, size: number): ByteRange | null | undefined {
    const [, first = '', last = ''] = FileConditions.oneRange.exec(text.trim()) ?? [];

    if (first + last === '') return undefined;

    // "-5" asks for the last five bytes
    const start = first === '' ? Math.max(0, size - Number(last)) : Number(first);
    const end = first === '' || last === '' ? size - 1 : Math.min(Number(last), size - 1);

    return start > end ? null : { start, end };
  }

  private static isSameVersion(condition: string | undefined, version: FileVersion): boolean {
    if (!condition) return true;
    if (condition.includes('"')) return FileConditions.isListed(condition, version.etag);

    return Date.parse(version.lastModified) <= Date.parse(condition);
  }
}
