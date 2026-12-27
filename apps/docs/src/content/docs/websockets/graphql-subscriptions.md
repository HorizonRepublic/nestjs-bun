---
title: GraphQL subscriptions
searchTitle: GraphQL subscriptions in NestJS on Bun
description: How to serve GraphQL subscriptions on Bun, on their own, with gateways, or next to Socket.IO.
---

On Bun, GraphQL [subscriptions](https://docs.nestjs.com/graphql/subscriptions) need a server from `@nestjs-bun/platform-ws`. Pass it to `graphql-ws`:

```ts file="websockets/graphql-subscriptions/app.module.ts" {6,16}

```

The short form `'graphql-ws': true` does not work, and neither does a `WebSocketServer` from `ws`. In both cases clients are refused, and the log points you to `BunSubscriptionServer`.

Install these versions, because `@nestjs/apollo` 14 doesn't start with `@apollo/server` 6:

```sh
bun add @nestjs/graphql @nestjs/apollo @apollo/server@5 @as-integrations/express5@1 graphql@16
bun add graphql-ws graphql-subscriptions @nestjs/websockets @nestjs-bun/platform-ws
```

Then call `app.useWebSocketAdapter(new BunWsAdapter(app))` before `app.listen()`, even if you have no gateways, because `BunWsAdapter` is what lets the subscriptions into the server.

## Next to Socket.IO

When your gateways use Socket.IO, open the server for subscriptions with `attach()` instead:

```ts file="websockets/graphql-subscriptions/socket-io/main.ts" region="attach" title="main.ts" {2-4}

```

Keep the line with `BunIoAdapter`. Without it, Nest loads its own adapter, which starts without an error but serves nobody.

## Who may subscribe

Only pages from the application's own host may connect. To allow others, list them in `allowedOrigins` on `BunWsAdapter` or in `attach()`, as described in [Authentication](/websockets/authentication/#which-pages-may-connect).

:::danger[Warning]
A user check in your own adapter does not cover subscriptions, and anybody could subscribe. Pass `verifyClient` to `BunSubscriptionServer` too. To use a provider there, configure the module with `forRootAsync()` and inject it.
:::

## Limits

Messages can be up to 1 MiB. To allow larger ones, raise `maxPayload` in two places: on `BunSubscriptionServer`, and on `BunWsAdapter` or in `attach()`. The `maxConcurrentMessages` and `gracefulShutdown` options of `BunWsAdapter` have no effect on subscriptions.

A gateway can't use the same path as the subscriptions. To change theirs, set `path` on `BunSubscriptionServer`.
