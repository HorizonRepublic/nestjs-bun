---
title: Limits and timeouts
searchTitle: Body limits and timeouts in NestJS on Bun
description: The limits on requests and connections, their defaults, how to change them, and what Bun can't do.
---

`BunAdapter` refuses requests that are too large, too deep or too slow:

| Limit                                | Default        | Above it | Option                                                                  |
| ------------------------------------ | -------------- | -------- | ----------------------------------------------------------------------- |
| JSON or form body                    | 100 KB         | `413`    | `limit` of [`useBodyParser()`](/http/body-parsing/#larger-bodies)       |
| Fields in a form                     | 1000           | `413`    | `parameterLimit` of `useBodyParser('urlencoded')`                       |
| Any other body, such as an upload    | 128 MB         | `413`    | [a parser with a higher `limit`](/http/file-upload/#files-above-128-mb) |
| Route parameter                      | 100 characters | `414`    | `maxParamLength`                                                        |
| Path segments                        | 32             | `404`    | `maxPathSegments`, up to 99                                             |
| Silent connection                    | 10 s           | closed   | `idleTimeout`                                                           |
| Time for a parsed body, or one chunk | 60 s           | closed   | `bodyTimeout`                                                           |
| Running requests after `app.close()` | 10 s           | closed   | [`shutdownTimeout`](/production/graceful-shutdown/)                     |

Set the ones you need. These values work behind a proxy that keeps connections for 60 seconds:

```ts file="production/limits-and-timeouts/main.ts" region="options" title="main.ts" {2-5,9}

```

Docker has to wait [longer than `shutdownTimeout`](/production/graceful-shutdown/#time-for-running-requests). All times are in milliseconds. `idleTimeout` and `bodyTimeout` accept 1000 to 255,000, or `0` for no limit.

While your handler is working on a request, no limit cuts it off, however long it takes. The one exception is a body that nobody reads over HTTPS, described in [What Bun cannot do](#what-bun-cannot-do).

## Slow clients

- A body that a parser reads, such as JSON or a form, has to arrive completely within `bodyTimeout`. For a body that is read as a stream, as Multer does with an upload, the time counts for each chunk instead.
- `bodyTimeout` also runs while a guard or middleware works before an upload. Raise it if they take long.
- A client has `idleTimeout` to take a small answer. For files and answers above 64 KB, it has at least two minutes.

## What Bun cannot do

These limits come from Bun's server, and were last checked with Bun 1.5.0.

| Bun                                                    | What it means for you                                                                                                                                                           |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| sends a stream without `Content-Length`                | Browsers show no progress ([bun#10507](https://github.com/oven-sh/bun/issues/10507)). Files keep their length, but [not behind `compression`](/http/sending-files/#compression) |
| refuses large bodies and headers itself                | An empty `413` above 128 MB, and a `431` above about 16 KB or 200 lines of headers. Exception filters do not see them                                                           |
| doesn't send your status text, trailers or early hints | `response.statusMessage` and `writeEarlyHints()` have no effect, and `addTrailers()` throws                                                                                     |
| doesn't expose the raw socket                          | `ws`, and `http-proxy-middleware` for WebSocket, can't share the port                                                                                                           |
| drops the rest of an unread body when you answer       | [Read a body](/request-and-response/) to the end before you answer                                                                                                              |
| has one message size limit per port                    | Declare the [gateway](/websockets/gateways/#paths-and-ports) with the largest `maxPayload` first                                                                                |

On Linux, slow WebSocket clients can look as if they had stopped: see [Slow clients](/websockets/slow-clients/#details). The adapter only serves HTTP/1.1. For HTTP/2, use a proxy.

Over HTTPS, `bodyTimeout` keeps running while nobody reads the body. Raise it if you have handlers that leave a body unread and work longer than that.

A request with two `Host` headers, or with both `Content-Length` and chunks, gets a `400`, because two servers could interpret it differently.

A client that sends `Connection: close` and takes more than a minute to read a download may occasionally lose the end of it. HTTP/1.1 clients keep the connection open by default and aren't affected.
