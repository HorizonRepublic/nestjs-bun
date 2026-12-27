import { join } from 'node:path';

import { LabContent } from '../content/lab-content.ts';

/** Files that the build of the servers puts next to them. */
export abstract class LabFiles {
  /** Set for each server by the one who starts it, as an executable has no folder of its own. */
  public static readonly folderVariable = 'BENCH_ASSETS';

  public static readonly largePath: string = join(
    process.env[LabFiles.folderVariable] ?? '',
    LabContent.fileName,
  );
}
