/** A stream closed before its end; coded as Node's. */
export class StreamClosedError extends Error {
  public override readonly name = 'StreamClosedError';
  public readonly code = 'ERR_STREAM_PREMATURE_CLOSE';

  public constructor() {
    super('Premature close');
  }
}
