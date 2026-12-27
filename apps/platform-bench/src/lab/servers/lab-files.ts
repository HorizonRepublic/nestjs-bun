import { join } from 'node:path';

import { InvalidBenchSettingError } from '../../errors/invalid-bench-setting.error.ts';
import { LabContent } from '../content/lab-content.ts';

/** Files that the build of the servers puts next to them. */
export abstract class LabFiles {
  /** Set for each server by the one who starts it, as an executable has no folder of its own. */
  public static readonly folderVariable = 'BENCH_ASSETS';

  public static readLargePath(): string {
    const folder = process.env[LabFiles.folderVariable] ?? '';

    if (folder === '') {
      throw new InvalidBenchSettingError(
        LabFiles.folderVariable,
        folder,
        'the folder of the build',
      );
    }

    return join(folder, LabContent.fileName);
  }
}
