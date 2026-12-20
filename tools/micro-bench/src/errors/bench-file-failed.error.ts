/** A bench file failed to build or to run. */
export class BenchFileFailedError extends Error {
  public override readonly name = 'BenchFileFailedError';

  public constructor(file: string, step: string, output: string) {
    super(`${file}: ${step} failed:\n${output}`);
  }
}
