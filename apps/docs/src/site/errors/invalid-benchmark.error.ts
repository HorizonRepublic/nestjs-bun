/** Numbers that the page about benchmarks cannot show. */
export class InvalidBenchmarkError extends Error {
  public override readonly name = 'InvalidBenchmarkError';
}
