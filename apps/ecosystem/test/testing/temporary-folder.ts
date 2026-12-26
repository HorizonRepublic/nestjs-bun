import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** A folder with the given files, for packages that read theirs from the disk. */
export class TemporaryFolder implements AsyncDisposable {
  private constructor(public readonly path: string) {}

  public static async create(files: Readonly<Record<string, string>>): Promise<TemporaryFolder> {
    const path = await mkdtemp(join(tmpdir(), 'ecosystem-'));

    await Promise.all(
      Object.entries(files).map(async ([name, text]) => Bun.write(join(path, name), text)),
    );

    return new TemporaryFolder(path);
  }

  public async [Symbol.asyncDispose](): Promise<void> {
    await rm(this.path, { recursive: true });
  }
}
