/** The bench folder has no bench files, so there is nothing to measure. */
export class NoBenchFilesError extends Error {
  public override readonly name = 'NoBenchFilesError';

  public constructor(folder: string) {
    super(`No *.bench.ts files in ${folder}; check the folder given to the bench target.`);
  }
}
