/** A request path with a bad percent-escape or a "#"; NodeAdapter answers 400. */
export class MalformedPathError extends Error {
  public override readonly name = 'MalformedPathError';

  public constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : 'Malformed percent-encoding in the path', {
      cause,
    });
  }
}
