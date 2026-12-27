import { chmod, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

import { NodeBinary } from '../node-binary.ts';

describe('NodeBinary.find', () => {
  const chosen = process.env[NodeBinary.variable];
  let folder: string;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'bench-node-'));
  });

  afterEach(async () => {
    if (chosen === undefined) delete process.env[NodeBinary.variable];
    else process.env[NodeBinary.variable] = chosen;

    await rm(folder, { recursive: true });
  });

  it('gives a path that holds in every folder', async () => {
    // Given
    const path = join(folder, 'node');

    await Bun.write(path, '#!/bin/sh\necho 26.0.0\n');
    await chmod(path, 0o755);
    process.env[NodeBinary.variable] = relative(process.cwd(), path);

    // When / Then
    expect(await NodeBinary.find()).toEqual({ path, version: '26.0.0' });
  });
});
