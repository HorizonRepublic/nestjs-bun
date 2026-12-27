import type { Stats } from 'node:fs';
import { readFileSync, statSync } from 'node:fs';
import { stat } from 'node:fs/promises';

/**
 * A file that `bun build --compile --asset` has put into the executable; with `--aot` Bun treats it
 * as one on disk.
 *
 * Why: Bun 1.5 has no `Bun.file().stat()` and no `createReadStream()` for it. There is no issue of
 * Bun about that yet, so look again on each upgrade.
 */
export abstract class EmbeddedFile {
  // Now, as a later build may take the place of this one while it runs
  private static readonly builtAt: Date =
    statSync(process.execPath, { throwIfNoEntry: false })?.mtime ?? new Date();

  /** Its own time is always 1970, by which caches would keep the file of an earlier build. */
  public static async readStats(path: string): Promise<Stats> {
    const { builtAt } = EmbeddedFile;

    return Object.assign(await stat(path), { mtime: builtAt, mtimeMs: builtAt.getTime() });
  }

  /** From memory, as no stream of `node:fs` can open it. */
  public static read(path: string, start: number, end: number): Uint8Array {
    return readFileSync(path).subarray(start, end + 1);
  }
}
