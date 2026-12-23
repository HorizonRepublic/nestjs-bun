import type { Stats } from 'node:fs';

/** A file with what `stat()` tells about it. */
export interface FoundFile {
  readonly path: string;
  readonly stats: Stats;
}
