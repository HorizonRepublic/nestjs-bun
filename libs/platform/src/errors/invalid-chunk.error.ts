/** A stream gave a response something other than text or bytes. */
export class InvalidChunkError extends TypeError {
  public override readonly name = 'InvalidChunkError';

  public constructor(type: string) {
    super(
      `A StreamableFile can only send strings and bytes, but its stream gave a value of type ${type}.`,
    );
  }
}
