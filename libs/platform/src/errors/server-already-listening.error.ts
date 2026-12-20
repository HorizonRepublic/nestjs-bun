/** `listen()` was called on a server that is already listening, as `net.Server` reports it. */
export class ServerAlreadyListeningError extends Error {
  public override readonly name = 'ServerAlreadyListeningError';
  public readonly code = 'ERR_SERVER_ALREADY_LISTEN';

  public constructor() {
    super('The server is already listening; call close() before listening again.');
  }
}
