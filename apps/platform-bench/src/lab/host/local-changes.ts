import { join } from 'node:path';

/** Tells apart two states of the code that have the same commit. */
export abstract class LocalChanges {
  /** Only sources: files that a run writes are no change of what it measures. */
  private static readonly newSources = ':/*.ts';

  /** A hash of all that differs from the commit; empty when nothing does. */
  public static async hash(folder: string): Promise<string> {
    const [changes, listed] = await Promise.all([
      Bun.$`git diff HEAD --binary`.cwd(folder).nothrow().quiet(),
      Bun.$`git ls-files --others --exclude-standard -z -- ${LocalChanges.newSources}`
        .cwd(folder)
        .nothrow()
        .quiet(),
    ]);

    // Without git there is no commit to differ from
    if (changes.exitCode !== 0) return '';

    const names = listed
      .text()
      .split('\0')
      .filter((name) => name !== '');

    if (changes.stdout.length === 0 && names.length === 0) return '';

    const hasher = new Bun.CryptoHasher('sha256').update(changes.stdout);

    for (const name of names.toSorted()) {
      // oxlint-disable-next-line no-await-in-loop -- few files, in a fixed order
      hasher.update(name).update(await Bun.file(join(folder, name)).bytes());
    }

    return hasher.digest('hex');
  }
}
