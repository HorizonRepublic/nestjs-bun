import { ReadStream } from 'node:fs';
import type { Readable } from 'node:stream';

import type { FileStream } from '../../types/response.ts';

/** The file behind a stream, for Bun to send instead: faster, and with its length. */
export abstract class FileSource {
  /** Null when the stream reads no plain file, or somebody has begun to read it. */
  public static async find(source: Readable): Promise<Blob | null> {
    if (!FileSource.isUntouched(source)) return null;

    try {
      const size = await FileSource.measure(source);

      return size === null || source.destroyed ? null : FileSource.cut(source, size);
    } catch {
      // The stream itself reports what is wrong with the file
      return null;
    }
  }

  // The size, or null when the name now belongs to another file, or the stream has a file system of its own
  private static async measure(source: FileStream): Promise<number | null> {
    const descriptor = await FileSource.waitForDescriptor(source);

    const [open, named] = await Promise.all([
      Bun.file(descriptor).stat(),
      Bun.file(source.path).stat(),
    ]);

    return open.isFile() && open.ino === named.ino && open.dev === named.dev ? open.size : null;
  }

  private static cut(
    { path, start = 0, end = Number.POSITIVE_INFINITY }: FileStream,
    size: number,
  ): Blob {
    const file = Bun.file(path);

    return start === 0 && end >= size ? file : file.slice(start, Math.min(end + 1, size));
  }

  private static isUntouched(source: Readable): source is FileStream {
    return (
      source instanceof ReadStream &&
      typeof source.path === 'string' &&
      source.bytesRead === 0 &&
      source.readableFlowing === null &&
      source.readableEncoding === null &&
      source.listenerCount('data') + source.listenerCount('readable') === 0
    );
  }

  private static waitForDescriptor(source: FileStream): Promise<number> {
    if (typeof source.fd === 'number') return Promise.resolve(source.fd);

    return new Promise((resolve, reject) => {
      source.once('open', resolve).once('error', reject);
    });
  }
}
