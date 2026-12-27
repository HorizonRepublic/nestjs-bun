/** The servers could not be bundled or compiled, so there is nothing to measure. */
export class BuildFailedError extends Error {
  public override readonly name = 'BuildFailedError';

  public constructor(what: string, output: string) {
    super(`Building ${what} failed; run "bun run typecheck" first. The output was:\n${output}`);
  }
}
