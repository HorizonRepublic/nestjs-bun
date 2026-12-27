import { chmod, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

import { ResultStore } from '../../run/result-store.ts';
import { LabCli } from '../lab-cli.ts';

describe('LabCli', () => {
  const systemPath = process.env['PATH'];
  const lines: string[] = [];
  let folder: string;
  let sut: LabCli;

  // Another Bun on the PATH, which must not build what this one reports
  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'bench-cli-'));
    await Bun.write(join(folder, 'bun'), '#!/bin/sh\nexit 1\n');
    await chmod(join(folder, 'bun'), 0o755);
    process.env['PATH'] = `${folder}${delimiter}${systemPath}`;

    lines.length = 0;

    sut = new LabCli((line) => {
      lines.push(line);
    });
  });

  afterEach(async () => {
    process.env['PATH'] = systemPath;
    await sut.abort();
    await rm(folder, { recursive: true });
  });

  const runQuick = async (
    scenario: string,
    output: string,
    ...args: readonly string[]
  ): Promise<number> =>
    sut.execute([
      'quick',
      '--scenarios',
      scenario,
      '--targets',
      'executable-jit',
      '--output',
      output,
      ...args,
    ]);

  it('proves an executable that this Bun has built', async () => {
    // Given
    const output = join(folder, 'run.json');

    // When / Then
    expect(await runQuick('start', output)).toBe(0);
    expect((await ResultStore.read(output)).measurements).toHaveLength(1);
    expect(lines.join('\n')).toContain('1 measurements, 0 invalid');
  }, 60_000);

  it('fails when a scenario does not work', async () => {
    // Given: no server lives with so little memory until the end of the load
    const args = ['--memory-limit', '1', '--duration', '1'];

    // When / Then
    expect(await runQuick('text', join(folder, 'broken.json'), ...args)).toBe(1);
    expect(lines.join('\n')).toContain('1 invalid');
  }, 60_000);
});
