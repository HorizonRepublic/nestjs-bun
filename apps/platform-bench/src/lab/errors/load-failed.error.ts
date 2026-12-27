/** A load generator ended without numbers. */
export class LoadFailedError extends Error {
  public override readonly name = 'LoadFailedError';

  public constructor(generator: string, output: string) {
    super(`${generator} gave no numbers; is the server still there? Its output was:\n${output}`);
  }
}
