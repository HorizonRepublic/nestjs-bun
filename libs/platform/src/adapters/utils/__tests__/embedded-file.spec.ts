import { stat } from 'node:fs/promises';

import { EmbeddedFile } from '../embedded-file.ts';

// Any file will do; test/embedded-assets.spec.ts asks a real executable
describe('EmbeddedFile', () => {
  it('has the size of the file and the time of the executable', async () => {
    // When
    const stats = await EmbeddedFile.readStats(import.meta.path);

    // Then
    const { mtime } = await stat(process.execPath);

    expect(stats.isFile()).toBe(true);
    expect(stats.size).toBe(Bun.file(import.meta.path).size);
    expect([stats.mtime, stats.mtimeMs]).toEqual([mtime, mtime.getTime()]);
  });

  it('gives a part of the file, its last byte included', () => {
    // When
    const part = EmbeddedFile.read(import.meta.path, 1, 5);

    // Then
    expect(new TextDecoder().decode(part)).toBe('mport');
  });
});
