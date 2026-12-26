# Integrations

Most packages of the Nest ecosystem need nothing special; [Packages of the ecosystem](ecosystem.md) lists those we have tried. Two things to know:

- Some packages ask `getType()` of the adapter for the platform. It answers "node", as requests and responses follow Nest's Node adapter. A package that refuses "node", or knows only Express, may work with `new BunAdapter({ platformType: 'express' })`; with `'bun'` your own code can tell this adapter apart, but `@nestjs/apollo` does not start.

- The HTTP server emits `request` for tools that watch requests. Listeners only watch: the route runs for every request, also when a listener answers it or the other listeners are removed. Requests that a gateway takes, but for polls when a tool follows the requests, and those refused while the application closes, are not among them.

  The server cannot tell of connections: a listener of `connection` is accepted and never called. A listener of `upgrade` is refused, unless `BunWsAdapter` or `BunSubscriptionServer.attach()` is there to serve GraphQL subscriptions.

## Sentry

`@sentry/nestjs` works as its guide for Nest shows, with `import './instrument.ts'` first in `main.ts`. Start with `bun --preload @sentry/bun/import src/main.ts`, with `@sentry/bun` of the same version installed, 11.15 or newer: without it, traces have no names of routes, controllers and filters. A bundle or an executable needs the plugin of `@sentry/bun/plugin` when it is built instead. Do not add `bunServerIntegration()` nor call `init()` of `@sentry/bun`, or each request is traced twice.

It works because the server tells of each request on the channel `http.server.request.start` of `node:diagnostics_channel`, as a server of `node:http` does on Node, polling of Socket.IO included. As there, messages on a WebSocket have no request of their own: use `Sentry.withIsolationScope()` before `setUser()` in a gateway. Other tools that follow it work too, when they subscribe before `app.listen()`.

## Traces

OpenTelemetry and Datadog watch servers of `node:http` or `Bun.serve`, and learn little of our requests. Middleware that opens a span for each brings them back with OpenTelemetry, and joins the trace of the caller:

```ts
import { context, propagation, SpanKind, trace } from '@opentelemetry/api';
import type { BunHttpRequest, BunHttpResponse, NextFunction } from '@nestjs-bun/platform';

export function traceRequest(
  request: BunHttpRequest,
  response: BunHttpResponse,
  next: NextFunction,
): void {
  const parent = propagation.extract(context.active(), request.headers);
  const span = trace
    .getTracer('http')
    .startSpan(request.method, { kind: SpanKind.SERVER }, parent);

  response.once('close', () => {
    const route = request.route?.path;

    if (route !== undefined) span.updateName(`${request.method} ${route}`);

    span.setAttribute('http.response.status_code', response.statusCode);
    span.end();
  });

  context.with(trace.setSpan(parent, span), next);
}
```

Add it first of all: `app.use(traceRequest)`. Spans for `fetch` need nothing. Datadog names each request by a pattern of ours, such as `/:p1/:p2`: set `resource.name` of the active span in an interceptor, from `request.route.path`.

## Another server in front

`app.getHttpAdapter().getInstance()` is a function for `createServer()` of `node:http`, so wrappers for serverless platforms and `supertest` can take the application without `listen()`; call `app.init()` first. The other server then decides about timeouts and connections, answers go out in chunks without a length, and WebSocket gateways do not run. What it has set on the request is there too, such as a user or a body that it has parsed, but for `params`, `route`, `hosts`, `app` and what it has set under a symbol. When it sets the bytes of a body and leaves the stream unread, as wrappers for serverless platforms do, a parser that takes the request still parses them; Node would give the bytes. `exclude()` of middleware and of the CSRF protection compares its `originalUrl`, when it has set one, so with a prefix that it has cut from `url`, as on Node.

Several applications may share one adapter, each with its own global prefix: `init()` all of them, and call `listen()` on the one created last. An unknown path or an error in middleware goes to the exception filters of the application whose prefix the path has.

## GraphQL subscriptions

`Bun.serve` gives nobody a raw socket, which the "ws" package needs. Use our server in its place, and `BunWsAdapter`, which shares the port with it:

```ts
const app = await NestFactory.create(AppModule, new BunAdapter());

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
