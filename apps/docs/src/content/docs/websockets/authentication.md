---
title: Authentication
searchTitle: Authenticate WebSockets in NestJS on Bun
description: How to check users and pages before a WebSocket connection opens, with a provider or express-session.
---

`BunWsAdapter` checks which page is connecting, but not which user. Check the user in `verifyClient`, before the connection opens. In this example, `findUser()` stands for your own lookup:

```ts file="websockets/authentication/simple/cats.gateway.ts" {13-14,16-17}

```

When it returns `false`, the client gets a `401`. To send a different answer, take a second parameter and call it: `callback(isAllowed, status, message, headers)`. A page in a browser cannot read this answer and only sees a closed connection. If `verifyClient` throws, the client gets a `500` and the error is logged.

Do not rely on a guard alone: guards run for each message, not for the connection. An `async handleConnection()` isn't the right place either, since messages can arrive before it has finished. For `BunIoAdapter`, see [Socket.IO](/websockets/socket-io/#users).

:::tip[Hint]
Use a cookie, because a page can't set an `Authorization` header on a WebSocket. A token in the query string ends up in logs. If you have to use one, let it expire after a few seconds.
:::

## Using a provider

A decorator can't reach your providers, but your own adapter can. It also protects every gateway, including the ones somebody adds later. `SessionsService` stands for your own service:

```ts file="websockets/authentication/session-ws.adapter.ts" {22,27-29,31,33,35}

```

Set it with `app.useWebSocketAdapter(new SessionWsAdapter(app))`. `handleConnection(client, request)` receives the same request, and your gateways can read the user from `request.user`.

With this adapter in place, a `verifyClient` in a decorator no longer has any effect. The provider needs the default scope, because a request-scoped one has no single instance.

## With express-session

Middleware from `app.use()` does not run for a handshake, so the adapter has to run it. `readSession` is the function that `session({ ... })` returns. Use the same one in `app.use(readSession)`:

```ts file="websockets/authentication/express-session/session-ws.adapter.ts" {8,15,17}

```

You need `Reflect.apply()` because the `express-session` types only accept an Express request. A handshake doesn't set a cookie or prolong the session.

## Signing out

A connection stays open after its session ends. Store the user with each client, and close that user's connections at logout:

```ts file="websockets/authentication/sign-out/cats.gateway.ts" region="sign-out" title="cats.gateway.ts" {7,12}

```

`request.user` is set by the adapter from [Using a provider](#using-a-provider). With express-session, read `request.session.user` instead. Otherwise `signOut()` finds nobody, and you get no error.

Call `signOut()` wherever a user signs out or gets blocked. It only reaches clients of its own process. With several processes, send the name through [Redis](/websockets/gateways/#several-processes) and call it in all of them.

## Which pages may connect

Browsers send your cookies with every handshake, no matter which page opens it, and CORS doesn't apply. Without a check, any website could connect as your signed-in user. That's why, by default, only pages from the application's own host may connect, on any port. All others get a `403`.

List a frontend on another host in `allowedOrigins`, either on `BunWsAdapter` or on your own adapter:

```ts file="websockets/authentication/origins/main.ts" region="adapter" title="main.ts" {3}

```

| Value                                    | Allows, besides your own host |
| ---------------------------------------- | ----------------------------- |
| `'https://app.example.com'`, or an array | these pages                   |
| a regular expression                     | pages whose origin matches it |
| `(origin, req) => boolean`               | whatever the function decides |
| `'*'`                                    | every page                    |

End a regular expression with `$`. Otherwise a pattern for `https://app.example.com` also matches `https://app.example.com.evil.com`.

Behind a proxy that changes the `Host` header, set [`trustProxy`](/http/proxies/) or add the origin of your own pages to the list.

:::danger[Warning]
An allowed origin tells you nothing about the user. Clients other than browsers send no `Origin` and are let in. Check every client in `verifyClient`, even on a private network.
:::
