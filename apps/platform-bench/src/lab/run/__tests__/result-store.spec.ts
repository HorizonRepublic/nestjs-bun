import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { InvalidResultFileError } from '../../errors/invalid-result-file.error.ts';
import { LabResults } from '../../testing/lab-results.ts';
import { ResultStore } from '../result-store.ts';

describe('ResultStore', () => {
  let folder: string;
  let path: string;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'bench-store-'));
    path = join(folder, 'deep', 'run.json');
  });

  afterEach(async () => {
    await rm(folder, { recursive: true });
  });

  it('keeps every measurement in the file, and one again in place of the first', async () => {
    // Given
    const sut = await ResultStore.create(path, LabResults.build({}, { isComplete: false }));
    const invalid = LabResults.buildMeasurement({ problems: ['wrong'] });
    const valid = LabResults.buildMeasurement();
    const other = LabResults.buildMeasurement({ round: 2 });

    // When
    await sut.add(invalid);
    await sut.add(other);
    await sut.add(valid);
    await sut.finish(true);

    // Then
    const saved = await ResultStore.read(path);

    expect(saved.measurements).toEqual([other, valid]);
    expect(saved.isComplete).toBe(true);
    expect(sut.current).toEqual(saved);
  });

  it('never replaces a file, and goes on with it when asked', async () => {
    // Given
    const result = LabResults.build({ express: [{ throughput: 1 }] });

    await ResultStore.create(path, result);

    // When / Then
    await expect(ResultStore.create(path, LabResults.build({}))).rejects.toThrow(/--resume/);
    expect((await ResultStore.resume(path)).current.measurements).toEqual(result.measurements);
  });

  it.each([
    ['no JSON', 'text'],
    ['the format', '{"format": 0}'],
  ])('refuses a file: %s', async (reason, content) => {
    // Given
    await Bun.write(path, content);

    // When
    const reading = ResultStore.read(path);

    // Then
    await expect(reading).rejects.toThrow(InvalidResultFileError);
    await expect(reading).rejects.toThrow(reason);
  });

  it('refuses a file that is not there', async () => {
    await expect(ResultStore.read(path)).rejects.toThrow(/does not exist/);
  });
});
