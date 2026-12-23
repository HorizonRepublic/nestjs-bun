# Integrations

Most packages of the Nest ecosystem need nothing special: Passport, the throttler, Terminus and the validation pipes work as they are. Two things to know:

- **GraphQL** (`@nestjs/apollo`) starts only on platforms it has a name for. Tell it that the request and response are those of Nest's Node adapter, which they follow:

  ```ts
  const app = await NestFactory.create(AppModule, new BunAdapter({ platformType: 'node' }));
  ```

  `platformType` is what `getType()` of the adapter returns, "bun" unless given. Any package that asks for the platform by name can be helped the same way; "express" is for older ones.

  Queries and mutations work. Subscriptions over WebSockets need the `upgrade` event of the server and are refused at the start.

- The HTTP server emits `request` for tools that watch requests. Listeners only watch: the route runs for every request, also when a listener answers it or the other listeners are removed. Requests that a WebSocket gateway takes, and those refused while the application closes, are not among them.

  The server cannot tell of connections: a listener of `connection` is accepted and never called. Listeners of events that would answer requests, such as `upgrade`, are refused.
