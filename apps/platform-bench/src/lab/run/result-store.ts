import { mkdir, rename } from 'node:fs/promises';
import { dirname } from 'node:path';

import { InvalidResultFileError } from '../errors/invalid-result-file.error.ts';
import type { LabResult, Measurement } from '../types/result.ts';

/** The file of a run, written after each measurement so that nothing gets lost. */
export class ResultStore {
  public static readonly format = 1;

  private constructor(
    private readonly path: string,
    private result: LabResult,
  ) {}

  /** Begins a new file and never replaces one, which may hold the hours of another run. */
  public static async create(path: string, result: LabResult): Promise<ResultStore> {
    if (await Bun.file(path).exists()) {
      throw new InvalidResultFileError(
        path,
        'it exists already; go on with it by --resume, or name another --output',
      );
    }

    const store = new ResultStore(path, result);

    await mkdir(dirname(path), { recursive: true });
    await store.save();

    return store;
  }

  /** Goes on with a file as it is. */
  public static async resume(path: string): Promise<ResultStore> {
    return new ResultStore(path, await ResultStore.read(path));
  }

  public static async read(path: string): Promise<LabResult> {
    const file = Bun.file(path);

    if (!(await file.exists())) throw new InvalidResultFileError(path, 'it does not exist');

    const result: LabResult = await file.json().catch(() => {
      throw new InvalidResultFileError(path, 'it is no JSON');
    });

    if (result.format !== ResultStore.format) {
      throw new InvalidResultFileError(path, `it has not the format ${ResultStore.format}`);
    }

    return result;
  }

  public get current(): LabResult {
    return this.result;
  }

  /** Adds a measurement, in place of an earlier one that was invalid. */
  public async add(measurement: Measurement): Promise<void> {
    const others = this.result.measurements.filter(
      ({ scenario, target, round }) =>
        scenario !== measurement.scenario ||
        target !== measurement.target ||
        round !== measurement.round,
    );

    this.result = { ...this.result, measurements: [...others, measurement] };
    await this.save();
  }

  public async finish(isComplete: boolean): Promise<void> {
    this.result = { ...this.result, isComplete };
    await this.save();
  }

  /** Renamed into place, so that an interruption leaves the old file or the new one. */
  private async save(): Promise<void> {
    const draft = `${this.path}.part`;

    this.result = { ...this.result, updatedAt: new Date().toISOString() };
    await Bun.write(draft, `${JSON.stringify(this.result, null, 1)}\n`);
    await rename(draft, this.path);
  }
}
