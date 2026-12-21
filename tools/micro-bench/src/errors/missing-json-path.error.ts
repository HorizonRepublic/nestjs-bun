/** --json was given without the file to write the result to. */
export class MissingJsonPathError extends Error {
  public override readonly name = 'MissingJsonPathError';

  public constructor() {
    super('--json needs a file path after it, for example --json results/head.json.');
  }
}
