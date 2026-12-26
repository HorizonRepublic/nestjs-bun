/** A text for the end of a connection that does not fit into its last message. */
export class InvalidCloseReasonError extends Error {
  public override readonly name = 'InvalidCloseReasonError';

  public constructor(maxLength: number) {
    super(`The reason to close a WebSocket may have ${maxLength} bytes of UTF-8 at most.`);
  }
}
