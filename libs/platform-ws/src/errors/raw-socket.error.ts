/** A listener of "upgrade" wants a raw socket, such as a `WebSocketServer` of the "ws" package. */
export class RawSocketError extends Error {
  public override readonly name = 'RawSocketError';

  public constructor() {
    super(
      'Bun gives no raw socket to a listener of "upgrade"; for GraphQL set subscriptions: { "graphql-ws": { server: new BunSubscriptionServer() } }.',
    );
  }
}
