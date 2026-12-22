/** A bench file failed to run. */
export class BenchFileFailedError extends Error {
  public override readonly name = 'BenchFileFailedError';

  public constructor(file: string, output: string) {
    super(`${file} failed:\n${output}`);
  }
}
