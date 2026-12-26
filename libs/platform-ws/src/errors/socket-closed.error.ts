/**
 * What a send callback gets once the client has gone.
 *
 * @publicApi
 */
export class SocketClosedError extends Error {
  public override readonly name = 'SocketClosedError';

  public constructor() {
    super('The WebSocket is closed.');
  }
}
