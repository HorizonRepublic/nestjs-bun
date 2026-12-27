/** A scenario, a target or an application was asked for by a name that does not exist. */
export class UnknownLabNameError extends Error {
  public override readonly name = 'UnknownLabNameError';

  public constructor(kind: string, given: string, known: readonly string[]) {
    super(`Unknown ${kind} "${given}"; use one of: ${known.join(', ')}.`);
  }
}
