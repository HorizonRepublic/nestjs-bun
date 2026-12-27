---
title: Slow clients
searchTitle: Slow WebSocket clients and backpressure in NestJS
description: Which clients get disconnected because they read too slowly, and how to send large data at a pace they can keep up with.
---

Whatever a client hasn't read yet waits in your application's memory. On Node.js, `WsAdapter` and `IoAdapter` do not disconnect anyone for that, but `BunWsAdapter` and `BunIoAdapter` do. A client is disconnected when either:

- more than `maxSendBufferSize` is waiting, 64 MiB by default
- more than `stalledBufferSize` is waiting, 8 MiB by default, and the amount hasn't gone down for `stalledTimeout`, 30 seconds by default

The client sees the code `1006`. Have it reconnect and ask for what it missed. In your log, you'll find a line like this:

```text
A client was dropped, as more than 8388608 bytes waited for it, and did not become less for 30000 ms.
```

There's one exception: if `broadcast()` or `publish()` on `BunWsAdapter` goes above `maxSendBufferSize`, nothing is logged and only `handleDisconnect()` is called.

:::danger[Warning]
Each client may use up to 64 MiB. With many clients, set a lower `maxSendBufferSize` in the adapter options, or the slow ones can fill the memory between them.
:::

## Sending a lot of data

Send large data in parts, and wait for the `client.send()` callback before you send the next one. The callback runs when the part has left the application:

```ts file="websockets/slow-clients/cats.gateway.ts" region="steps" title="cats.gateway.ts" {3,13}

```

If the client has gone, the callback gets a `SocketClosedError` and the loop ends.

With Socket.IO, wait for `client.timeout(ms).emitWithAck()` instead. Socket.IO's pings queue up behind your messages, which means a client has to read everything within the gateway's `pingTimeout`, 20 seconds by default. Raise it if you send a lot.

## Clients that send too much

`BunWsAdapter` handles up to 1000 messages per client at the same time (`maxConcurrentMessages`). Above that, it stops reading from the client, and nothing is lost. `BunIoAdapter` counts per event, and disconnects a client when more than 10,000 messages are waiting (`maxWaitingMessages`).

To stop reading for reasons of your own, call `client.pause()`, and later `client.resume()`.

## Details

- On Linux, the system reports what a client has read in steps of about 1.5 MB. A client that reads less than about 50 KB a second may look as if it had stopped. Raise `stalledTimeout` for such clients.
- A client that reads as fast as you send, but never catches up, also counts as stalled.
- With `idleTimeout: 0`, a client that has data waiting but reads none of it is still dropped after 120 seconds, or after `stalledTimeout` if that's longer. It only stays connected for good if you set `stalledTimeout: 0` as well.
