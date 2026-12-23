/** The server for subscriptions got a socket of another HTTP server. */
export class ForeignSocketError extends Error {
  public override readonly name = 'ForeignSocketError';

  public constructor() {
    super(
      'BunSubscriptionServer needs an application on BunAdapter; use a WebSocketServer of "ws" elsewhere.',
    );
  }
}
