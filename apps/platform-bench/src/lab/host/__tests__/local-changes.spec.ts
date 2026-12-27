import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { LocalChanges } from '../local-changes.ts';

describe('LocalChanges.hash', () => {
  let folder: string;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'bench-changes-'));
    await Bun.write(join(folder, 'adapter.ts'), '1');

    const settings = ['-c', 'user.name=test', '-c', 'user.email=test@example.com'];
    const unattended = ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false'];

    await Bun.$`git init && git add . && git ${settings} ${unattended} commit -m first`
      .cwd(folder)
      .quiet();
  });

  afterEach(async () => {
    await rm(folder, { recursive: true });
  });

  it('is empty for the commit itself, also next to files of a run', async () => {
    // Given
    await Bun.write(join(folder, 'run.json'), '{}');

    // When / Then
    expect(await LocalChanges.hash(folder)).toBe('');
  });

  it('differs between two states of an edited or a new source', async () => {
    // Given
    const states: string[] = [];

    for (const [name, content] of [
      ['adapter.ts', '2'],
      ['adapter.ts', '3'],
      ['new.ts', '1'],
      ['new.ts', '2'],
    ] as const) {
      // When
      // oxlint-disable-next-line no-await-in-loop -- each state follows from the one before
      await Bun.write(join(folder, name), content);
      // oxlint-disable-next-line no-await-in-loop -- as above
      states.push(await LocalChanges.hash(folder));
    }

    // Then
    expect(new Set([...states, '']).size).toBe(5);
  });

  it('knows nothing outside of a repository', async () => {
    // Given
    await rm(join(folder, '.git'), { recursive: true });

    // When / Then
    expect(await LocalChanges.hash(folder)).toBe('');
  });
});
