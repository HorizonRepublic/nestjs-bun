/** Thrown at startup when gateways or subscriptions have no adapter that could serve them. */
export class MissingGatewayAdapterError extends Error {
  public override readonly name = 'MissingGatewayAdapterError';

  public constructor() {
    super(
      'Nothing serves the gateways or subscriptions of this application. Before listen(), call app.useWebSocketAdapter() with new BunWsAdapter(app) of @nestjs-bun/platform-ws, or with new BunIoAdapter(app) of @nestjs-bun/platform-socket.io for Socket.IO. GraphQL subscriptions without BunWsAdapter, also next to BunIoAdapter, need BunSubscriptionServer.attach(app) of @nestjs-bun/platform-ws.',
    );
  }
}
