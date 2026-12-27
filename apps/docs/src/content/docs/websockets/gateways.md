---
title: Gateways
searchTitle: NestJS WebSocket gateways on Bun
description: How to serve NestJS gateways over plain WebSocket on Bun, broadcast to clients, and move from WsAdapter.
---

`BunWsAdapter` serves your [gateways](https://docs.nestjs.com/websockets/gateways) over plain WebSocket, on the same port as the rest of your application. Install it:

```sh
bun add @nestjs/websockets @nestjs-bun/platform-ws
```

Then set it before `app.listen()`:

```ts file="websockets/gateways/main.ts" {10}

```

Without this line, the application fails to start, or Nest asks you to install `@nestjs/platform-socket.io`.

By default, only pages from the application's own host may connect. [Authentication](/websockets/authentication/) shows how to allow other hosts and how to check users.

## WebSocket or Socket.IO

An application uses one adapter for all its gateways, so you have to choose. For both protocols at once, [write an adapter that combines them](/websockets/socket-io/#plain-websocket-next-to-socketio).

| What you need               | `BunWsAdapter`                             | [`BunIoAdapter`](/websockets/socket-io/) |
| --------------------------- | ------------------------------------------ | ---------------------------------------- |
| Client                      | `WebSocket` in the browser or any language | `socket.io-client`                       |
| Reply to a specific message | you send an event back                     | acknowledgements                         |
| Lost connection             | your client has to reconnect               | the library reconnects                   |
| Network without WebSocket   | no connection                              | keeps using HTTP requests                |
| Groups of clients           | [topics](#broadcasting)                    | rooms and namespaces                     |
| Several processes           | you relay messages yourself                | a Redis adapter                          |

## The client

`handleConnection(client, request)` and `@ConnectedSocket()` give you a `BunWsClient`:

- `client.data` is an object for your own values. It lives as long as the connection, and its type is `Record<string, unknown>`.
- `client.send()` sends an event object (as JSON), a string or bytes.
- `client.close(code, reason)` closes the connection. Your own codes can be anything from 3000 to 4999. `client.terminate()` drops the connection without a closing handshake.
- `client.on()` listens for `message`, `close`, `ping` and `pong`. There is no `addEventListener()` or `onmessage`.
- `request.ip` is the client's address, and `request.query` holds the query parameters.

To type your own values, extend `BunWsClient` and use your type for the handler parameters:

```ts file="websockets/gateways/cats.gateway.ts" region="client" title="cats.gateway.ts" {2}

```

## Paths and ports

A gateway's `path` has to match exactly, and defaults to `/`. A connection to any other path gets a `404`, or a `426` if the gateway has its own port.

`@WebSocketGateway(3001, { host: '127.0.0.1' })` gives the gateway its own port. Without `host`, the port is open on every address of the machine. When the port is already taken, `app.listen()` rejects with a `GatewayPortError`.

Gateways that share such a port need the same `host`. Bun also has only one message size limit per port, so declare the gateway with the largest `maxPayload` first.

An option that has no effect here, such as `cors`, stops the application from starting. The [reference](/reference/platform-ws/) lists all the options.

## Broadcasting

`@WebSocketServer()` gives you the `BunWsServer` for the gateway's path, and `server.broadcast()` sends to all of its clients. To reach only some of them, such as the people in a chat room, use a topic. A topic exists as long as it has clients. In this example, `isRoom()` stands for your own check:

```ts file="websockets/broadcasting/chat.gateway.ts" region="chat" title="chat.gateway.ts" {8,10,20,22}

```

`client.publish(topic, message)` sends to everyone in the topic except the client itself. Topics belong to a path, so gateways on different paths can reuse the same names.

:::danger[Warning]
If the client chooses the topic, check it before you call `subscribe()`. Otherwise anyone can read any topic. `publish()` works even for a client that isn't in the topic, so check `client.isSubscribed()` first.
:::

### Several processes

`broadcast()` and `publish()` only reach clients connected to the same process. With several processes, pass each message through Redis:

```ts file="websockets/broadcasting/several/chat.relay.ts" {13,17,23-25,29}

```

You need two Redis clients, because a connection that is subscribed can't send other commands. Keep `maxRetries`: without it, the process stops receiving messages after a longer outage, and nothing is logged. While a process has no connection to Redis, its clients miss the messages sent in the meantime.

The gateway sends messages to the relay and publishes what comes back:

```ts file="websockets/broadcasting/several/chat.gateway.ts" region="relay" title="chat.gateway.ts" {1,4-6,18}

```

Don't inject the gateway into the relay as well. That's a circular dependency, and the application won't start.

## Messages

Messages are JSON with `event` and `data`. If a message isn't valid JSON, or there's no handler for its event, it's ignored: the client gets no answer and nothing is logged.

For another format, pass a `messageParser` to the adapter. It receives a string or a `Buffer` and returns `{ event, data }`, or nothing if the message should be ignored. Don't let the parser throw. Every error is logged, so any client could flood your log.

If a client offers subprotocols, the first one is accepted. To choose another, set `handleProtocols` on the gateway.

## Behind a proxy

The adapter pings an idle client for the first time after 108 seconds, but many proxies drop idle connections after 60. Either raise the timeout in the [proxy](/http/proxies/#nginx), or set `idleTimeout: 60_000` on `BunWsAdapter`, which sends the ping after 48 seconds.

## Coming from WsAdapter

```sh
bun add @nestjs-bun/platform-ws
bun remove @nestjs/platform-ws ws
```

Your clients and most gateways don't need any changes. These are the differences:

| With `WsAdapter`                            | With `BunWsAdapter`                                                                         |
| ------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Pages from any host may connect             | Name other hosts in [`allowedOrigins`](/websockets/authentication/#which-pages-may-connect) |
| `WebSocket` and `WebSocketServer` from `ws` | `BunWsClient` and `BunWsServer`                                                             |
| `client.onmessage`, `addEventListener()`    | `client.on()` and `client.once()`                                                           |
| `client._socket.remoteAddress`              | `request.ip` in `handleConnection()`                                                        |
| A loop over `server.clients`                | Still works, but `server.broadcast()` replaces it                                           |
| `perMessageDeflate` per gateway             | An adapter option, for messages sent with `{ compress: true }`                              |
| Options without an effect are ignored       | The application fails to start                                                              |
| A gateway on its own port serves every path | It serves `/`, or its `path`                                                                |
| Messages can be up to 100 MiB               | Up to 1 MiB, see `maxPayload`                                                               |
| A client that stops reading stays connected | It gets [disconnected](/websockets/slow-clients/)                                           |
| `bindMessageHandler()` in your own adapter  | The application fails to start. Use `messageParser`                                         |
| `client.send()` takes a `Blob`              | Send `await blob.bytes()`                                                                   |
