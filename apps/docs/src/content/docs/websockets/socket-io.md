---
title: Socket.IO
searchTitle: Socket.IO gateways in NestJS on Bun
description: How to serve Socket.IO clients on Bun, handle origins, users and sessions, scale out with Redis, and move from IoAdapter.
---

`BunIoAdapter` serves your [gateways](https://docs.nestjs.com/websockets/gateways) to Socket.IO clients. It extends Nest's `IoAdapter`, which is why you need `@nestjs/platform-socket.io` as well:

```sh
bun add @nestjs/websockets @nestjs/platform-socket.io socket.io @nestjs-bun/platform-socket.io
```

Set the adapter before `app.listen()`:

```ts file="websockets/socket-io/main.ts" {4,10}

```

Gateways, rooms, namespaces and acknowledgements work as you're used to. When a client sends you the name of a room, check it before you call `client.join(name)`. Every client also has a room named after its own id. Without the check, one client could read what's meant for another.

## Pages from other hosts

Only pages from the application's own host may connect, and others get a `403`. To let your frontend in, list it in the gateway: `@WebSocketGateway({ cors: { origin: 'https://app.example.com', credentials: true } })`. `credentials` lets the browser send cookies.

On Node.js, `cors` only restricts Socket.IO's HTTP requests (polling). Here it applies to WebSocket too.

:::danger[Warning]
`cors: true` lets every page in, and browsers send your cookies along. Never use it if your users sign in with a cookie.
:::

- Pages from your own host on another port may connect, but for polling the browser needs `cors` as well.
- Clients other than browsers send no `Origin` and are let in. An `origin` function is called with `undefined` for them.
- Behind a proxy that changes `Host`, set [`trustProxy`](/http/proxies/) or list your own origin.

## Users

Check the user in a Socket.IO middleware, which you add in `afterInit()`. `SessionsService` stands for your own service, and `Server` and `Socket` come from `socket.io`:

```ts file="websockets/socket-io/users/users.gateway.ts" region="use" title="users.gateway.ts" {7-12,14-15}

```

The client receives the error message in its `connect_error` event. Catch the errors in your own code, because Socket.IO does not wait for a promise, and the client would hang.

`server.use()` only guards one namespace, and a client can go straight to another. Add the middleware in the gateway of each namespace.

To refuse a client before it reaches any namespace, set `allowRequest: (request, callback) => ...` in the gateway options and call `callback(null, false)`.

### Sessions

Call `server.engine.use(readSession)` in `afterInit()` to run Express middleware such as `express-session` or Passport. You'll find the result on `socket.request`, for example `socket.request.session`. Give `app.use()` the same middleware or the same store.

The middleware runs for each HTTP request a client makes. To check only new clients, skip requests that have `request._query.sid`.

## Several processes

Rooms and broadcasts only reach clients of the same process. To run several, write your own adapter that adds Socket.IO's Redis adapter:

```sh
bun add @socket.io/redis-adapter redis
```

```ts file="websockets/socket-io/redis/redis-io.adapter.ts" region="adapter" title="redis-io.adapter.ts" {28-32,34,40}

```

Set it with `app.useWebSocketAdapter(await RedisIoAdapter.connect(app, url))`. Both Redis clients have to be connected before `app.listen()`, or the process misses messages from the others. With `ioredis` 5, wait for the `ready` event, not for `connect`.

A client that uses polling has to reach the same process each time. Either set up sticky sessions in your load balancer, or set `transports: ['websocket']` in the client.

## Plain WebSocket next to Socket.IO

An application has only one WebSocket adapter. To serve both protocols, write one that hands each gateway to `BunWsAdapter` or `BunIoAdapter`, as [both.adapter.ts](https://github.com/HorizonRepublic/nestjs-bun/blob/main/apps/docs/examples/websockets/socket-io/both/both.adapter.ts) does. There, a gateway with a `path` speaks plain WebSocket. Both kinds share the port but keep their own rules: `allowedOrigins` for plain WebSocket, the gateway's `cors` for Socket.IO.

## Coming from IoAdapter

Even if your code never mentions `IoAdapter`, you still need the line with `BunIoAdapter`, because otherwise Nest uses its own adapter.

| With `IoAdapter`                                                              | With `BunIoAdapter`                                                 |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `cors` only restricts polling                                                 | It restricts WebSocket too, with a `403`                            |
| Without `cors`, any page may open a WebSocket                                 | Only pages from your own host may                                   |
| `allowEIO3: true` lets in version 2 clients                                   | The application fails to start. Update the clients                  |
| `/socket.io/socket.io.js` is served                                           | Returns a `404`. Bundle `socket.io-client` with your pages          |
| `perMessageDeflate` has many options                                          | Only `threshold` is supported                                       |
| `socket.handshake.address` is the proxy's address                             | It's the client's address if the proxy is [trusted](/http/proxies/) |
| A client that stops reading stays connected                                   | It gets [disconnected](/websockets/slow-clients/)                   |
| Reason `transport error` after a message that is too large, or a broken frame | `transport close`                                                   |

Messages can be up to 1 MB, as on Node.js. To change that, set `maxHttpBufferSize` on the gateway.
