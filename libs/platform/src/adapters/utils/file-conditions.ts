import type { RequestHeaders } from '../../types/request.ts';
import type { ByteRange, FileVersion } from '../../types/send-file.ts';

/** What a client asks about a file it knows: a newer one only, or a part of it (RFC 9110). */
export abstract class FileConditions {
  private static readonly anyVersion = '*';
  private static readonly weakPrefix = /^W\//;
  private static readonly noCache = /(?:^|,)\s*no-cache\s*(?:,|$)/;

  // One range, read as loosely as Bun does; for several, a whole file is a valid answer
  private static readonly oneRange = /^\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$/i;

  /** The client wanted another version than the one there is now. */
  public static areFailed(headers: RequestHeaders, version: FileVersion): boolean {
    const match = headers['if-match'];

    if (match) return !FileConditions.isListed(match, version.etag);

    // False without either date, too
    return Date.parse(version.lastModified) > Date.parse(headers['if-unmodified-since'] ?? '');
  }

  /** The client has this version already. */
  public static isFresh(headers: RequestHeaders, version: FileVersion): boolean {
    if (FileConditions.noCache.test(headers['cache-control'] ?? '')) return false;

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
    headers: RequestHeaders,
    version: FileVersion,
    size: number,
  ): ByteRange | null | undefined {
    // A part of another version would not fit to what the client has
    return FileConditions.isSameVersion(headers['if-range'], version)
      ? FileConditions.parseRange(headers['range'] ?? '', size)
      : undefined;
  }

  // One that runs backwards is refused too, as Bun does with some of them
  private static parseRange(range: string, size: number): ByteRange | null | undefined {
    const [, first = '', last = ''] = FileConditions.oneRange.exec(range) ?? [];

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
