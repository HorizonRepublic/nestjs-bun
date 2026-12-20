/** A request body that is not valid JSON; Nest answers it with 400 Bad Request. */
export class InvalidJsonBodyError extends SyntaxError {
  public override readonly name = 'InvalidJsonBodyError';

  public constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : 'Invalid JSON in the request body', { cause });
  }
}
