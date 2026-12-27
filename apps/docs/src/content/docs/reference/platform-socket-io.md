---
title: '@nestjs-bun/platform-socket.io'
searchTitle: "@nestjs-bun/platform-socket.io API reference"
description: Options, types and errors of the NestJS Socket.IO adapter for Bun, with their defaults.
---

`new BunIoAdapter(app, options?)` takes an application that runs on `BunAdapter`. Pass the new adapter to `app.useWebSocketAdapter()` before you call `app.listen()`. To see it in use, read [Socket.IO](/websockets/socket-io/).

## `BunIoAdapterOptions`

| Option                  | Default      | What it does                                                                                                               |
| ----------------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `maxConcurrentMessages` | `1000`       | How many messages of one event are handled at the same time for each client. Any others wait. `Infinity` removes the limit |
| `maxWaitingMessages`    | `10_000`     | How many messages of one event may wait. A client that sends more is disconnected                                          |
| `maxSendBufferSize`     | `67_108_864` | How many bytes may be queued for a client before the next message disconnects it                                           |
| `stalledBufferSize`     | `8_388_608`  | How many bytes may be queued for a WebSocket client that is not catching up                                                |
| `stalledTimeout`        | `30_000`     | How many milliseconds such a client has to catch up. At least 1000, or `0` for no limit                                    |
| `trustProxy`            | `false`      | For gateways on their own port: see [Proxies](/http/proxies/#whom-to-trust). The others use the `BunAdapter` setting       |

The application fails to start if you pass an unknown option.

`createIOServer(port, options?)` creates the server for a gateway. You can override it in your own class, for example to add a [Redis](/websockets/socket-io/#several-processes) adapter. Call `super.createIOServer()` there and return the server it gives you.

## Gateway options

`@WebSocketGateway(port, options)` takes the Socket.IO server options, typed as `IoServerOptions`. Two of them differ from Socket.IO on Node.js:

| Option              | Default       | What it does                                                                                                                                                                |
| ------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cors`              | own host only | The [origins](/websockets/socket-io/#pages-from-other-hosts) whose pages may connect, by polling and by WebSocket. `true`, or an object without `origin`, allows every page |
| `perMessageDeflate` | `false`       | `true` compresses messages of 1024 bytes and more. Use `{ threshold }` to change that size. There are no other settings                                                     |

The following options work as described in the [Socket.IO documentation](https://socket.io/docs/v4/server-options/), with the same defaults: `path`, `addTrailingSlash`, `transports`, `allowUpgrades`, `allowRequest`, `maxHttpBufferSize`, `pingInterval`, `pingTimeout`, `upgradeTimeout`, `connectTimeout`, `cookie`, `adapter`, `parser`, `connectionStateRecovery` and `cleanupEmptyChildNamespaces`. `namespace` is a [Nest option](https://docs.nestjs.com/websockets/gateways).

With any other option, including `serveClient`, `allowEIO3` and `httpCompression`, the application fails to start.

Gateways with different paths on the same port each keep their own `maxHttpBufferSize` and `perMessageDeflate`. The first one decides what the port allows, so declare the gateway that needs the most first. A later one that needs more throws a `GatewayConflictError`.

## Types

Use `IoServer` with `@WebSocketServer()` and `IoClient` with `@ConnectedSocket()`. They are the `Server` and `Socket` types from `socket.io`. `IoMessageHandler` describes a method with `@SubscribeMessage()`, and you need it if you write your own `bindMessageHandlers()`.

## Errors

| Error              | When it occurs                                                                                   |
| ------------------ | ------------------------------------------------------------------------------------------------ |
| `GatewayPortError` | A gateway's own port cannot be opened, usually because it is already taken. `port` is its number |

`GatewayConflictError` means that two servers have the same path, or that a later gateway needs a larger `maxHttpBufferSize` or compression.
