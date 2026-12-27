/** A server sent something that is no answer of HTTP/1.1. */
export class InvalidAnswerError extends Error {
  public override readonly name = 'InvalidAnswerError';

  public constructor(reason: string) {
    super(`The answer cannot be read, as ${reason}. Ask the server by hand to see more.`);
  }
}
