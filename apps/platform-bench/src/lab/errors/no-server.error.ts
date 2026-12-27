/** The numbers of a server were asked for while none runs. */
export class NoServerError extends Error {
  public override readonly name = 'NoServerError';

  public constructor() {
    super('No server runs; start one before asking for its numbers.');
  }
}
