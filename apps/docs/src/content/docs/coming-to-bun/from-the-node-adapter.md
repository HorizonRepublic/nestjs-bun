---
title: From the Node adapter
searchTitle: Migrate NestJS from NodeAdapter to Bun
description: What to change and what to expect when you move a NestJS application from platform-node's NodeAdapter to BunAdapter.
---

`BunAdapter` follows `NodeAdapter` from `@nestjs/platform-node`. To switch, install `@nestjs-bun/platform`, replace `new NodeAdapter()` with `new BunAdapter()`, and start the application with `bun src/main.ts`. The options `trustProxy`, `maxParamLength` and `querystringParser` mean the same in both.

In your types, `NodeRequest` becomes `BunHttpRequest`, and `NodeResponse` becomes `BunHttpResponse`. Keep `@nestjs/platform-node` installed if you import `FileInterceptor` from it.

## What changes for most applications

| With `NodeAdapter`                              | With `BunAdapter`                                                               | To keep the old behavior                                                |
| ----------------------------------------------- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Pages from any host may open a WebSocket        | Only pages from your own host                                                   | Name the other hosts: see [Authentication](/websockets/authentication/) |
| `owner[name]` in a form becomes a nested object | The field is called `'owner[name]'`                                             | `qs` as the parser: see [Body parsing](/http/body-parsing/)             |
| Paths can have any depth                        | Above 32 segments, you get a 404                                                | `maxPathSegments`                                                       |
| `app.close()` waits for every request           | It waits for 10 seconds                                                         | `shutdownTimeout: Infinity`                                             |
| A body can take 5 minutes to arrive             | It has 60 seconds in total, or 60 seconds per part when you read it as a stream | `bodyTimeout`                                                           |

The `useBodyParser()` options `onProtoPoisoning` and `onConstructorPoisoning` do not exist here, and the application fails to start with them.

## Requests and responses

[Request and response](/request-and-response/) lists what Bun does differently with headers, statuses and bodies. Coming from `NodeAdapter`, you'll also see these differences:

| What                                        | With `BunAdapter`                                                                                                                 |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `url` and `originalUrl`                     | Bun escapes what the client should have escaped: `?name="Tom"` becomes `?name=%22Tom%22`. This matters when you check a signature |
| A GET or HEAD with a body                   | The body is empty                                                                                                                 |
| Middleware that changes `Content-Type`      | The body parser still uses the type the client sent. Give the parser a `type` instead                                             |
| `/a/../b`, or a path with a `\`             | You get a 404 before any middleware runs                                                                                          |
| `response.end('<b>Tom</b>')` without a type | It's sent as `text/plain`. Node.js sends no type, and the browser guesses                                                         |
| A handler that returns a function           | It sends an empty body, not the function's source                                                                                 |

## Details

- Give each parameter its own path segment. With more than one in a segment, as in `/:user@:host`, several routes may match the same request, and `BunAdapter` may pick a different one than `NodeAdapter`.
- A response that middleware has started, but that no route takes over, is cut off after 5 seconds without new data. Call `response.setTimeout()` to change that.
