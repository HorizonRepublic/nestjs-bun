---
title: '@nestjs-bun/platform-ws'
searchTitle: "@nestjs-bun/platform-ws API reference"
description: Options, types and errors of the NestJS WebSocket adapter for Bun, with their defaults.
---

`new BunWsAdapter(app, options?)` takes an application that runs on `BunAdapter`. Pass the new adapter to `app.useWebSocketAdapter()` before you call `app.listen()`. To see it in use, read [Gateways](/websockets/gateways/).

## `BunWsAdapterOptions`

| Option                  | Default       | What it does                                                                                                              |
| ----------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `allowedOrigins`        | own host only | Other origins whose pages may connect: see [Authentication](/websockets/authentication/#which-pages-may-connect)          |
| `messageParser`         | JSON          | A [`WsMessageParser`](#types), which turns a message into an event. To set it later, call `adapter.setMessageParser()`    |
| `maxPayload`            | `1_048_576`   | The largest message a client may send, in bytes. A larger one closes the connection with code `1009`                      |
| `maxConcurrentMessages` | `1000`        | How many messages from one client are handled at the same time. Any others wait. `Infinity` removes the limit             |
| `idleTimeout`           | `120_000`     | How long a client may stay silent, without even answering a ping. From 1000 to 960,000, or `0` for no limit               |
| `maxSendBufferSize`     | `67_108_864`  | How many bytes may be queued for a client before the next message disconnects it                                          |
| `stalledBufferSize`     | `8_388_608`   | How many bytes may be queued for a client that is not catching up                                                         |
| `stalledTimeout`        | `30_000`      | How long such a client has to catch up. At least 1000, or `0` for no limit: see [Slow clients](/websockets/slow-clients/) |
| `perMessageDeflate`     | `false`       | Compresses messages that you send with `{ compress: true }`. All others are sent uncompressed                             |
| `gracefulShutdown`      | `false`       | Makes `app.close()` let running handlers finish                                                                           |
| `gracePeriod`           | `10_000`      | How long `app.close()` waits for those handlers                                                                           |
| `trustProxy`            | `false`       | For gateways on their own port: see [Proxies](/http/proxies/#whom-to-trust). The others use the `BunAdapter` setting      |

All times are in milliseconds. The application fails to start if you pass an unknown option or an invalid value.

## `BunGatewayOptions`

These are the options you can pass to `@WebSocketGateway(port, options)`. With any other option, the application fails to start:

| Option            | Default           | What it does                                              |
| ----------------- | ----------------- | --------------------------------------------------------- |
| `path`            | `'/'`             | The gateway's path. It has to match exactly               |
| `host`            | all addresses     | The address to listen on, for a gateway with its own port |
| `maxPayload`      | the adapter's     | The largest message a client may send to this gateway     |
| `verifyClient`    | none              | A [`VerifyClient`](#types), which decides who may connect |
| `handleProtocols` | the first offered | A [`HandleProtocols`](#types), which picks a subprotocol  |

To turn off either of the last two, set it to `false` or `null`.

## Handshake responses

| Status | Why                                                                                                                                    |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `400`  | The client requests the same subprotocol twice, or one with an invalid name                                                            |
| `401`  | `verifyClient` returned `false`. With a callback, you can choose another status                                                        |
| `403`  | The page comes from an origin that is not allowed                                                                                      |
| `404`  | There is no gateway on this path                                                                                                       |
| `426`  | On a gateway's own port: there is no gateway on this path, or the client did not request a WebSocket                                   |
| `500`  | `verifyClient` or an `allowedOrigins` function failed, or a gateway and the GraphQL subscriptions share this path. The error is logged |
| `503`  | The gateway is closing                                                                                                                 |

## `BunSubscriptionServer`

`new BunSubscriptionServer(options?)` serves [GraphQL subscriptions](/websockets/graphql-subscriptions/). Without a `BunWsAdapter`, call `BunSubscriptionServer.attach(app, options?)` before `app.listen()` to let subscriptions connect.

### `SubscriptionServerOptions`

| Option                            | Default          | What it does                                                                 |
| --------------------------------- | ---------------- | ---------------------------------------------------------------------------- |
| `path`                            | the GraphQL path | The path for subscriptions                                                   |
| `maxPayload`                      | `1_048_576`      | The largest message, but never more than `BunWsAdapter` or `attach()` allows |
| `verifyClient`, `handleProtocols` | none             | Same as for a [gateway](#bungatewayoptions)                                  |
| `noServer`                        | `true`           | An option from the `ws` package. Here it is always `true`                    |

### `SubscriptionAttachOptions`

`attach()` takes `allowedOrigins`, `maxPayload`, `maxSendBufferSize`, `stalledBufferSize`, `stalledTimeout` and `perMessageDeflate`, which work the same as in [`BunWsAdapter`](#bunwsadapteroptions).

## Types

| Type              | What it is                                                                                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `WsMessageParser` | `(message: string \| Buffer) => { event, data }`. Returns nothing if the message should be ignored                                   |
| `VerifyClient`    | `({ req, origin, secure }) => boolean`, or a promise of a boolean. Alternatively `(info, callback) => void`, with a `VerifyCallback` |
| `VerifyCallback`  | `(isAllowed, status?, message?, headers?) => void`                                                                                   |
| `HandleProtocols` | `(protocols: Set<string>, request) => string`. Return `false` to accept none                                                         |
| `WsSendOptions`   | The second argument of `client.send()`: `compress`, and `binary` to send a string as bytes or bytes as text                          |

## Errors

| Error               | When it occurs                                                                                                                          |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `SocketClosedError` | Passed to the callback of `client.send()`, `ping()` and `pong()` once the client has disconnected. Without a callback, you get no error |
| `GatewayPortError`  | A gateway's own port cannot be opened, usually because it is already taken. `port` is its number                                        |

`GatewayConflictError` means that two servers have the same path, that gateways on the same port have different `host` values, or that a later one has a larger `maxPayload`. `client.close()` throws an error for a code that is not allowed, such as 1005 or 2000, and for a reason longer than 123 bytes.
