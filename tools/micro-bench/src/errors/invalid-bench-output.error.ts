/** A bench file printed something that is not mitata's JSON report. */
export class InvalidBenchOutputError extends Error {
  public override readonly name = 'InvalidBenchOutputError';

  public constructor(output: string) {
    super(
      `Expected mitata's JSON report; end the bench file with MicroBench.emit(). Got: ${output.slice(0, 200)}`,
    );
  }
}
