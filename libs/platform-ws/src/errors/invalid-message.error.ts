/** A message that cannot be sent at once, as its bytes have to be read first. */
export class InvalidMessageError extends TypeError {
  public override readonly name = 'InvalidMessageError';

  public constructor() {
    super('A WebSocket cannot send a Blob; send the bytes that "await blob.bytes()" gives.');
  }
}
