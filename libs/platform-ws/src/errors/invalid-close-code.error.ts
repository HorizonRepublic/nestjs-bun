/** A close code that no WebSocket may send; the client would only see a broken connection. */
export class InvalidCloseCodeError extends Error {
  public override readonly name = 'InvalidCloseCodeError';

  public constructor(code: number) {
    super(
      `A WebSocket cannot close with the code ${code}; use 1000, or your own from 3000 to 4999.`,
    );
  }
}
