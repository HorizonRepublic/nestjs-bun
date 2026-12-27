# Socket.IO gateways

`@nestjs-bun/platform-socket.io` serves Nest's Socket.IO gateways on Bun, on the port of your application or on one of their own:

```ts
app.useWebSocketAdapter(new BunIoAdapter(app));
```

It extends `IoAdapter` of `@nestjs/platform-socket.io` and replaces the layer below the `socket.io` package with the official `@socket.io/bun-engine`. Clients stay as they are. For plain WebSocket, which is lighter, see [WebSocket gateways](websockets.md).

## Who may connect

```ts
@WebSocketGateway({
  cors: { origin: 'https://app.example.com', credentials: true },
  allowRequest: (req, callback) => callback(null, sessions.isValid(req.headers.cookie)),
})
export class ChatGateway implements OnGatewayInit {
  afterInit(server: Server) {
    server.use((socket, next) => next(isValid(socket.handshake.auth.token) ? undefined : new Error('unauthorized')));
  }
}
```

- **`cors.origin` decides for both transports.** Browsers apply CORS to polling only, so elsewhere any page can open the WebSocket. Here a page that is not listed gets a 403. A function is also asked about clients without an `Origin`, such as other servers, with `undefined`; an error it calls back with is a 400, as on Node. One that it throws or rejects with is a 400 too, and logged.
- **Pages of the own host may always connect**, on any port, and without `cors` nobody else. `cors: true`, or `cors` without an `origin`, lets every page in, as in the `cors` package. A `cors` function that calls back with `callback(null)` lets in only the own host, where that package lets in everybody. `callback(null, {})` lets every page in, here too.
- **Pages on another port need `cors` for polling**, or `transports: ['websocket']` in the client.
- **Behind a proxy that changes `Host`**, set [`trustProxy`](proxies.md) or list the origin. A gateway on a port of its own takes it from `new BunIoAdapter(app, { trustProxy })`.
- **`allowRequest` runs once for each client**, before it connects, for all namespaces. **`server.use()` guards only its own namespace** and sees `handshake.auth`: that of the gateway, or `/` without one. A client may join any other, so each gateway with a `namespace` needs a check in its own `afterInit()`.

## Sessions and Passport

Express middleware runs for a client as on Node, before `allowRequest`. What it leaves on the request is on `socket.request`:

```ts
// Once, for app.use(sessions) too
export const sessions = session(options);

afterInit(server: Server) {
  server.engine.use(sessions);
  server.engine.use(passport.initialize());
  server.engine.use(passport.session());
}

handleConnection({ request }: Socket) {
  request.user;
}
```

- **Share one `session()`**: each call without a `store` makes a memory store of its own, in which the sessions of the other are missing.
- It runs for **every request**, so for each poll too. To check only new clients, skip those that have `request._query.sid`; the engine refuses an id it does not know.
- Preflights of browsers are answered before it, as they carry no cookie.
- A page of a forbidden origin is refused before any middleware runs.
- An error passed to `next()` answers 400 and is logged. Middleware may also answer itself, such as with a 401.

## Your own adapter

A class that extends `IoAdapter` only needs another parent:

```ts
export class RedisIoAdapter extends BunIoAdapter {
  createIOServer(port: number, options?: IoServerOptions) {
    const server = super.createIOServer(port, options);

    server.adapter(this.adapterConstructor);

    return server;
  }
}
```

With `ioredis`, wait until both clients are ready before `app.listen()`. A subscription that is sent between "connect" and "ready" is lost without an error, and the process hears nothing from the others:

```ts
import { once } from 'node:events';

const publisher = new Redis(process.env.REDIS_URL);
const subscriber = publisher.duplicate();

await Promise.all([once(publisher, 'ready'), once(subscriber, 'ready')]);

const adapterConstructor = createAdapter(publisher, subscriber);
```

## Coming from `IoAdapter`

- An option that would do nothing throws at startup, among them `allowEIO3`, `serveClient: true` and, in `perMessageDeflate`, all but `threshold`.
- `perMessageDeflate` compresses messages from `threshold` bytes, 1024 by default. Answers to polling are not compressed.
- `cookie` marks clients that poll, as on Node; `cors` may be a function of the request.
- The path is matched exactly, so with `addTrailingSlash: false` the client needs the same option.
- `/socket.io/socket.io.js` is not served: bundle `socket.io-client` or load it from a CDN.
- `handshake.address` is the client behind a trusted proxy, not the proxy.
- A WebSocket client that falls behind is dropped by the next message once `maxSendBufferSize` bytes wait for it, 64 MiB by default, and earlier when more than `stalledBufferSize` waits, 8 MiB, and has not become less for `stalledTimeout`, 30 seconds; on Node there is no limit. Linux shows what a client reads only in steps of about 1.5 MB, so raise `stalledTimeout` when you send that much at once to clients that read less than about 50 KB a second. The pings wait behind the messages, as on Node, so a client may have no more than `pingTimeout` of the gateway, 20 seconds by default, to read all that waits for it: raise that for slow ones. For one that polls there is no such limit, only that of missed pings.
- To send no faster than a client on WebSocket reads (`transports: ['websocket']`), ask `socket.conn.transport.writable`, and wait for "drain" of `socket.conn` while it is false. "drain" comes after the current turn, not within `emit()`, and an error in its listener is logged. `socket.conn` has no "message" event: listen to "data".
- `server.engine.clients` is a `Map`, not an object by id: count with `clientsCount`.
- A client on WebSocket that breaks the protocol leaves with the reason `transport close`, not `transport error`.
- A client over `maxHttpBufferSize` leaves with the reason `transport close`, not `transport error`; one that polls gets a 413 and keeps its session.
- A request that is refused before the handshake, as with an unknown transport, carries no CORS headers.
- Each gateway keeps its own `maxHttpBufferSize`, but a server fixes the largest one, and whether it compresses, when it starts. One that you open later and that needs more gets a `GatewayConflictError`: open it before the application listens. One that only polls may ask for up to 128 MiB at any time.
- A gateway whose own port is taken stops the start with a `GatewayPortError`, which you can catch.
- `app.close()` waits up to `shutdownTimeout` of the application (at most 30 seconds, as on Node) until clients on WebSocket have read what was sent to them, which their answer to a ping tells. One that does not answer uses all of it; meanwhile new requests get a 503.
- `await server.close()` of your own does not wait for them, so do not end the process right after it. A slow client that you disconnect just before `app.close()` may miss the last of what was sent.
- A request whose `Host` is missing or no valid host gets a 400.
- With several processes, a client that polls has to reach the same one each time, as on Node.
