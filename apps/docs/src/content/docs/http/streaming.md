---
title: Streaming
searchTitle: Streaming and Server-Sent Events in NestJS on Bun
description: How streams and server-sent events behave on Bun when they go idle, the client disconnects, an error occurs or the application closes.
---

Generators, web streams and `@Sse()` work on `BunAdapter` as described in Nest's [Streaming responses](https://docs.nestjs.com/http/streaming-responses) and [Server-Sent Events](https://docs.nestjs.com/http/server-sent-events) chapters.

## Idle streams

Your events can be hours apart, because the adapter lifts Bun's `idleTimeout` for streams. A proxy in front of the application doesn't, and many drop an idle connection after 60 seconds. To keep it open, send an event such as `{ comment: 'ping' }` every 15 seconds. Browsers ignore this event, and sending it also reveals clients that lost their network without closing the connection.

With `gzip` on, nginx holds back small chunks of a stream. `@Sse()` already prevents that. For a generator, add `@Header('X-Accel-Buffering', 'no')` to the handler.

## When the client disconnects

Bun ends a generator at its next `yield`, and Nest unsubscribes from the `@Sse()` observable. Do your cleanup in `finally`, or in RxJS's `finalize()`. To stop work that is still running between two `yield`s, pass it `request.signal`, which aborts as soon as the client disconnects:

```ts file="http/streaming/reports.controller.ts" region="report" title="reports.controller.ts" {2,5,10}

```

`request.signal` works in every handler. It does not abort once the response has been sent completely.

## Closing the application

An open stream counts as a request in progress and holds up `app.close()` for the whole `shutdownTimeout`, which defaults to 10 seconds. End your streams when the application closes, as shown in [Graceful shutdown](/production/graceful-shutdown/#ending-streams).

## Errors

An error before the first chunk goes through your exception filters. After that, the connection is dropped and the error is logged, because the status has already been sent. With `@Sse()`, the client gets an event named `error` instead.
