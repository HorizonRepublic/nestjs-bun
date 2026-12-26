/** The server of a gateway is asked to close, and has closed before. */
export class ServerClosedError extends Error {
  public override readonly name = 'ServerClosedError';

  public constructor() {
    super('The server is not running');
  }
}
