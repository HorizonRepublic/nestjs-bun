import { constants } from 'node:fs';
import type { Stats } from 'node:fs';
import { access } from 'node:fs/promises';

/** Whether this process may read a file. */
export abstract class FileAccess {
  // Owner, group and others
  private static readonly everyone = 0o444;

  /**
   * Rejects for a file that cannot be read.
   *
   * Why: Bun opens a file only after the answer, when no filter could help any more.
   * Most files are readable for everyone, and asking costs more than `stat()` did.
   */
  public static async assertReadable(path: string, { mode }: Stats): Promise<void> {
    if ((mode & FileAccess.everyone) !== FileAccess.everyone) await access(path, constants.R_OK);
  }
}
