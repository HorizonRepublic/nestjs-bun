/** Thrown at startup when gateways or subscriptions have no adapter that could serve them. */
export class MissingGatewayAdapterError extends Error {
  public override readonly name = 'MissingGatewayAdapterError';

  public constructor() {
    super(
      'Nothing serves the gateways or subscriptions of this application. Before listen(), call app.useWebSocketAdapter() with new BunWsAdapter(app) of @nestjs-bun/platform-ws, or with new BunIoAdapter(app) of @nestjs-bun/platform-socket.io for Socket.IO; for GraphQL without gateways, call BunSubscriptionServer.attach(app).',
    );
  }
}
