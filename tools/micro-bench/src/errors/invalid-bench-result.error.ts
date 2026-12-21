/** A saved bench result is not the JSON that main.ts --json writes. */
export class InvalidBenchResultError extends Error {
  public override readonly name = 'InvalidBenchResultError';

  public constructor(path: string) {
    super(`${path} is not a micro-bench result; write it with main.ts --json.`);
  }
}
