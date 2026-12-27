/** Cores were named on a machine that cannot bind a process to them. */
export class MissingTasksetError extends Error {
  public override readonly name = 'MissingTasksetError';

  public constructor(cores: string) {
    super(
      `Cores "${cores}" need taskset, which only Linux has; run without the options for cores.`,
    );
  }
}
