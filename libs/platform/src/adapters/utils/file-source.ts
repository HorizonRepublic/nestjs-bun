import type { Stats } from 'node:fs';
import { read, ReadStream } from 'node:fs';
import type { Readable } from 'node:stream';

import type { FileStream } from '../../types/response.ts';
import { FileAccess } from './file-access.ts';

/**
 * The file a stream has opened, for Bun to send instead: faster, and with its length.
 *
 * Why: it is found by its descriptor, as by now its name may belong to another file.
 */
export abstract class FileSource {
  // Opening one of these gives the file of that descriptor, on Linux and on others
  private static readonly isLinux: boolean = process.platform === 'linux';

  private static readonly descriptorFolder: string = FileSource.isLinux
    ? '/proc/self/fd/'
    : '/dev/fd/';

  private static readonly fileSystemSymbol = 'kFs';
  private static readonly largestPage = 2 ** 16;

  /** Whoever listens to one of these reads the stream, and gets nothing when Bun sends the file. */
  public static readonly readingEvents: ReadonlySet<string | symbol> = new Set([
    'data',
    'readable',
    'end',
  ]);

  /** Whether the bytes of a stream are those of a file, and nobody waits for them. */
  public static isUntouched(source: Readable): source is FileStream {
    return (
      source instanceof ReadStream &&
      FileSource.ownsDescriptor(source) &&
      source.readableFlowing === null &&
      !FileSource.hasListeners(source) &&
      FileSource.givesFile(source)
    );
  }

  /** Whether a stream that nobody has begun to read would give the bytes of its file. */
  public static givesFile(source: ReadStream): boolean {
    return (
      source.bytesRead === 0 &&
      source.readableLength === 0 &&
      source.readableEncoding === null &&
      Reflect.get(source, 'pos') === Reflect.get(source, 'start') &&
      FileSource.readsPlainly(source)
    );
  }

  // One the application has opened may be in the middle of its file, unless it says where to begin, and
  // is not ours to close, unless the stream does so. Only Linux opens it anew: elsewhere Bun would go on
  // where the application has stopped to read
  private static ownsDescriptor(source: ReadStream): boolean {
    const isPlaced =
      typeof source.path === 'string' ||
      (FileSource.isLinux && typeof Reflect.get(source, 'start') === 'number');

    return isPlaced && Reflect.get(source, 'autoClose') === true;
  }

  // They would get nothing. "close" still comes, once Bun has opened the file: a listener may delete it
  private static hasListeners(source: Readable): boolean {
    return [...FileSource.readingEvents].some((event) => source.listenerCount(event) > 0);
  }

  // A class or a file system of its own may decrypt the bytes or hide some
  private static readsPlainly(source: ReadStream): boolean {
    const symbol = Object.getOwnPropertySymbols(source).find(
      ({ description }) => description === FileSource.fileSystemSymbol,
    );

    const fileSystem: unknown = symbol === undefined ? null : Reflect.get(source, symbol);

    return (
      typeof fileSystem === 'object' &&
      fileSystem !== null &&
      Reflect.get(fileSystem, 'read') === read &&
      Object.getPrototypeOf(source) === ReadStream.prototype &&
      !FileSource.hasOwnMethods(source)
    );
  }

  // Replaced on the stream itself, any of them may change what is read
  private static hasOwnMethods(source: ReadStream): boolean {
    return Object.getOwnPropertyNames(source).some(
      (name) => typeof Reflect.get(source, name) === 'function',
    );
  }

  /** Null for anything but a plain file. The stream has to stay open until Bun has opened it too. */
  public static async open(source: FileStream): Promise<Blob | null> {
    const { start = 0, end = Number.POSITIVE_INFINITY } = source;

    try {
      const descriptor = await FileSource.waitForDescriptor(source);
      const path = `${FileSource.descriptorFolder}${descriptor}`;
      const file = Bun.file(path);

      // Not by path: on macOS two calls at once for one path of /dev/fd can fail
      const status = await Bun.file(descriptor).stat();

      if (!status.isFile() || FileSource.isUnsure(status)) return null;

      // Bun opens it again, for which the process may have lost the permission
      await FileAccess.assertReadable(path, status);

      // One that was deleted cannot be opened again on every file system. Elsewhere it always can, and
      // reading here would move the position of the stream
      if (status.nlink === 0 && FileSource.isLinux) await file.slice(0, 1).bytes();

      const isWhole = start === 0 && end >= status.size;

      return isWhole ? file : file.slice(start, Math.min(end + 1, status.size));
    } catch {
      // The stream itself reports what is wrong with the file
      return null;
    }
  }

  // Files of the system say that they are empty, as in /proc, or tell the size of a page without any
  // blocks, as in /sys: only reading tells
  private static isUnsure({ size, blocks }: Stats): boolean {
    return size === 0 || (blocks === 0 && size <= FileSource.largestPage);
  }

  private static waitForDescriptor(source: FileStream): Promise<number> {
    if (typeof source.fd === 'number') return Promise.resolve(source.fd);

    return new Promise((resolve, reject) => {
      source.once('open', resolve).once('error', reject);
    });
  }
}
