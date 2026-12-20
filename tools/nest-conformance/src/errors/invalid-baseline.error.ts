/** The committed conformance baseline is not a tag with a list of case ids. */
export class InvalidBaselineError extends Error {
  public override readonly name = 'InvalidBaselineError';

  public constructor() {
    super(
      'The conformance baseline must hold a "tag" and a "passing" list of case ids; regenerate it.',
    );
  }
}
