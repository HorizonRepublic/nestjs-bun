# WebSocket gateways

`@nestjs-bun/platform-ws` serves Nest's gateways on Bun's own WebSocket server, on the port of your application or on one of their own:

```ts
app.useWebSocketAdapter(new BunWsAdapter(app));
```

Clients send `{ "event": "chat", "data": ... }` and get what the handler returns, as with `WsAdapter` of `@nestjs/platform-ws`. It speaks plain WebSocket; for Socket.IO clients see [Socket.IO gateways](socket-io.md).

## Who may connect

A handshake is an HTTP request, so cookies, headers and `req.ip` are there to check. Refuse it before the connection opens:

```ts
new BunWsAdapter(app, { allowedOrigins: ['https://app.example.com'] });

@WebSocketGateway({
  path: '/chat',
  verifyClient: async ({ req }) => sessions.isValid(req.headers.cookie),
})
```

- **Only pages of the own host may connect**, on any port and by HTTP or HTTPS. Browsers send cookies along from every page, and CORS does not apply to WebSocket. `allowedOrigins` adds others: a text, a RegExp, a list of both, or a function `(origin, req) => boolean`; `'*'` lets every page in. End a RegExp with `$`, or `https://app.example.com.evil.com` matches too.
- **Clients without an `Origin` header pass**, and those that name the own host as `wss://`: mobile applications and other servers do so, so check them with `verifyClient`.
- **Behind a proxy that changes `Host`**, set [`trustProxy`](proxies.md) or list the origin. Gateways on a port of their own take it from `new BunWsAdapter(app, { trustProxy })`.
- **The origin says nothing about the user.** A service without authentication on a private network stays open to pages whose own name points to it.
- **`verifyClient` returns a boolean** or a promise of one, or takes a callback `(isAllowed, status, message, headers)`. If it fails, the client gets a 500. An `AsyncLocalStorage` store for `handleConnection()` goes around the callback, `als.run(store, () => callback(true))`: one set after an `await` in a promise is lost.
- **Gateways on one path share one server**, with the options of the one Nest finds first. Nest refuses to start when a later one brings another `verifyClient`, but only warns about its other options.
- **Browsers cannot set `Authorization`** on a WebSocket. Use a cookie, or a short-lived token in the query or the first message.
- **Guards run for each message**, not for `handleConnection()`. Middleware does not run for a handshake at all.

## To many clients at once

`broadcast()` and `publish()` write a message once and let Bun send it, which is faster than a loop over `server.clients`:

```ts
@SubscribeMessage('join')
join(@ConnectedSocket() client: BunWsClient, @MessageBody() room: string) {
  client.subscribe(room);
  this.server.publish(room, { event: 'joined', data: room });
}
```

Topics belong to one path of one process. For several processes, pass messages on through a broker.

## Limits

| Option                  | Default | What happens above it                                                                   |
| ----------------------- | ------- | --------------------------------------------------------------------------------------- |
| `maxPayload`            | 1 MiB   | the client is dropped with the code 1009                                                |
| `maxConcurrentMessages` | 1000    | later messages of the client wait                                                       |
| `maxSendBufferSize`     | 64 MiB  | a client that falls behind is dropped                                                   |
| `stalledBufferSize`     | 8 MiB   | a client whose backlog does not become less for `stalledTimeout` (30,000 ms) is dropped |
| `idleTimeout`           | 120,000 | a client that answers no ping is dropped                                                |

A client over `maxSendBufferSize` misses new messages, so its connection ends: at once, when it reads again, or once `idleTimeout` has passed without a sign that it reads. The system hides small reads, so on Linux such a client has to read about 1 MB in that time to stay. This counts for a client that reads, too: send large data in steps, each from the callback of the one before.

A client over `maxConcurrentMessages` is not read from, so its close may be noticed only once one of its handlers has finished, and `handleDisconnect()` comes as late. The same goes for one that leaves its answers unread, above 1 MiB. What you send without being asked, such as a feed, does not stop the reading, so the client can still ask to end it; but when some of it goes out while a handler of that client runs, it counts as its answer once the handler is done, as with `WsAdapter`. What goes out by `broadcast()` or `publish()` alone usually does not count, but it is part of the 1 MiB. While `broadcast()` or `publish()` sends about as much as such a client reads, the reading may begin again only tens of seconds after its answers are out, on Linux most of all, and callbacks of `client.send()` come as late: Bun does not tell what a broadcast adds. A client that is not read from, also after `client.pause()`, is dropped once `idleTimeout` has passed without a sign that it takes what waits for it, even while a handler runs; the 1 MB above holds here too. With `idleTimeout: 0` that takes 120 seconds, or `stalledTimeout` when that is more, as a client that is still there but reads nothing looks the same as one whose network is gone; with `stalledTimeout: 0` as well it never happens.

Bun looks for idle clients every few seconds, so a short `idleTimeout` may take about ten seconds longer.

Each client may hold a little more than `maxSendBufferSize` in memory until it is dropped, so a server with many of them and large messages needs lower limits. A client that reads, but no faster than you send to it, does not catch up either, and is dropped above `stalledBufferSize` too: send it less, or raise that. On Linux what waits falls in steps of about 1.5 MB, so while more than `stalledBufferSize` waits a client has to read as much within `stalledTimeout`, about 50 KB a second by default, also when you send nothing more. Raise `stalledTimeout` when you send that much at once to slower clients.

The log names a client that is dropped for `maxSendBufferSize`, but not one that `broadcast()` or `publish()` was too much for.

`app.close()` closes clients with the code 1001. With `gracefulShutdown`, running handlers may finish first, for up to `gracePeriod` milliseconds; a client that waits for none gets nothing new, and is closed as soon as it has read everything sent to it before, which its answer to a ping tells. One that does not answer holds this up until `gracePeriod` is over. `client.close()` of your own works the same in this time, but not in `onModuleDestroy()` or `beforeApplicationShutdown()`, which come before it: a slow client may miss the end there. A client that is paused when its goodbye begins is read from again, but what it sends is lost: its `message` listeners are removed.

## Coming from `WsAdapter`

- `maxSendBufferSize` is 64 MiB, not 128, and a client that has stopped reading is dropped earlier, see above.
- Pages of other hosts are refused with a 403 unless `allowedOrigins` lists them.
- `server.close(callback)` calls back once the last client is gone, as with `WsAdapter`, though a slow one that you have closed may still read what was sent to it. Do not wait for that in `onModuleDestroy()` or `beforeApplicationShutdown()` without closing the clients yourself: the adapter closes them only after these hooks.
- A subclass with a `bindMessageHandler()` of its own stops the start, as nobody would call it: call it from a `bindMessageHandlers()` of your own, as that of `BunWsAdapter` does not, or read messages with `setMessageParser()`.
- An option that would do nothing throws at startup, `cors` among them; Nest itself only warns about those of a second gateway on the same path.
- A gateway on a port of its own without a `path` serves `/`, not every path.
- A gateway whose own port is taken stops the start with a `GatewayPortError`, which you can catch.
- A client that breaks the protocol, or sends more than `maxPayload`, gives no "error" event and no line in the log, only "close": with 1006, or with 1009 for a gateway whose `maxPayload` is not the largest on its port.
- A gateway that you add with `adapter.create()` once the application listens cannot take a `maxPayload` above the largest of those before it: that throws a `GatewayConflictError`. Without one, neither its own nor that of the adapter, it opens and takes messages up to that largest one, and up to 1 MiB at most. This is for the port of the application. On a port of its own, declare the gateway with the largest `maxPayload` first; one without it counts with that of the adapter.
- A `client.send()` that you replace gets the answers of handlers too, as with `WsAdapter`. Pass the callback on: `gracefulShutdown` waits for it.
- `client.readyState` goes from 1 to 3 at once, but for a graceful shutdown, and `close()` without a code tells the client 1000, not 1005.
- The callback of `client.send()` runs without an error when you close the client right after it: Bun then sends what waits, but does not tell when the client has it.
- `client.send()` knows no `fin`: each call is a whole message. It refuses a `Blob`: send the bytes that `await blob.bytes()` gives.
- The client has `on()` and `once()`, but not `addEventListener()`, `onmessage`, `onclose` and the like, `binaryType`, `extensions`, `url` or `_socket`: `handleConnection(client, request)` has the address in `request.ip`.
- The server of a gateway has no `address()`, no `options` and no "listening" event: on the port of the application, `app.getHttpServer().address()` tells.
- `perMessageDeflate` is set for the whole adapter, and only messages sent with `{ compress: true }` are compressed.
- A gateway with a port of its own shares it only with gateways of the same `host`.
