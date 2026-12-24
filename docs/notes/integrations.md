# Integrations

Most packages of the Nest ecosystem need nothing special: Passport, the throttler, Terminus and the validation pipes work as they are. Two things to know:

- **GraphQL** (`@nestjs/apollo`) starts only on platforms it has a name for. Tell it that the request and response are those of Nest's Node adapter, which they follow:

  ```ts
  const app = await NestFactory.create(AppModule, new BunAdapter({ platformType: 'node' }));
  ```

  `platformType` is what `getType()` of the adapter returns, "bun" unless given. Any package that asks for the platform by name can be helped the same way; "express" is for older ones.

  Subscriptions need one more step, see below.

- The HTTP server emits `request` for tools that watch requests. Listeners only watch: the route runs for every request, also when a listener answers it or the other listeners are removed. Requests that a WebSocket gateway takes, and those refused while the application closes, are not among them.

  The server cannot tell of connections: a listener of `connection` is accepted and never called. A listener of `upgrade` is refused, unless `BunWsAdapter` or `BunSubscriptionServer.attach()` is there to serve GraphQL subscriptions.

## Another server in front

`app.getHttpAdapter().getInstance()` is a function for `createServer()` of `node:http`, so wrappers for serverless platforms and `supertest` can take the application without `listen()`; call `app.init()` first. The other server then decides about timeouts and connections, answers go out in chunks without a length, and WebSocket gateways do not run.

Several applications may share one adapter, each with its own global prefix: `init()` all of them, and call `listen()` on the one created last. An unknown path or an error in middleware goes to the exception filters of the application whose prefix the path has.

## GraphQL subscriptions

`Bun.serve` gives nobody a raw socket, which the "ws" package needs. Use our server in its place, and `BunWsAdapter`, which shares the port with it:

```ts
const app = await NestFactory.create(AppModule, new BunAdapter({ platformType: 'node' }));

app.useWebSocketAdapter(new BunWsAdapter(app));

// In the module
GraphQLModule.forRoot<ApolloDriverConfig>({
  driver: ApolloDriver,
  autoSchemaFile: true,
  subscriptions: { 'graphql-ws': { server: new BunSubscriptionServer() } },
});
```

With Socket.IO gateways, or without any gateway, open the server for subscriptions yourself in place of `BunWsAdapter`:

```ts
app.useWebSocketAdapter(new BunIoAdapter(app));
BunSubscriptionServer.attach(app, { allowedOrigins: ['https://app.example.com'] });
```

Do not leave out `BunIoAdapter`: Nest would load its own adapter for the gateways, which starts next to `attach()` but serves nobody.

Resolvers, `context`, `onConnect` and the clients in the browser stay as they are. What differs from Node:

- Only pages of the own host may connect. Name others in `allowedOrigins` of `BunWsAdapter` or of `attach()`; browsers send cookies along, so any site could open a subscription otherwise.
- `'graphql-ws': true` and a `WebSocketServer` of "ws" do not work. The start fails without `BunWsAdapter` or `attach()`; with one of them, clients are refused and the log names this server.
- `maxPayload` is 1 MiB by default, and never more than that of `BunWsAdapter` or `attach()`.
- `maxConcurrentMessages` and `gracefulShutdown` of `BunWsAdapter` are for gateways only.
- Next to Socket.IO the lower `maxSendBufferSize` of the two counts for both, as Bun has one for the port.
- `extra.request` has headers and cookies, but no raw socket.
