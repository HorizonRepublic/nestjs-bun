/** A response got something other than text or bytes, from a handler or a stream. */
export class InvalidChunkError extends TypeError {
  public override readonly name = 'InvalidChunkError';

  public constructor(type: string) {
    super(`A response can only send strings and bytes, but got a value of type ${type}.`);
  }
}
