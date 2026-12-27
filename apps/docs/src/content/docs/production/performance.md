---
title: Performance
searchTitle: Make NestJS faster on Bun
description: Where the time of a request usually goes in a NestJS application on Bun, and what you can do about it.
---

`BunAdapter` is fast without any options. Most of the time goes into your own code. Start by profiling a busy route:

```sh
NODE_ENV=production bun --cpu-prof-md src/main.ts
```

Send some requests, then press Ctrl+C. [Bun](https://bun.com/docs/project/benchmarking) writes a file with the functions that took the most time, but only if the [shutdown hooks](/production/graceful-shutdown/) are on.

## Validation

Validating a list is often the most expensive part of a request. Libraries that prepare their schemas once, such as ArkType or Zod, need far less time than class decorators. Use them with Nest's `StandardSchemaValidationPipe`, as described in [Validation](https://docs.nestjs.com/application/validation). It works alongside `ValidationPipe`, which lets you move your busy routes first.

:::danger[Warning]
ArkType keeps fields that are not in the schema, such as `isAdmin`. Add `'+': 'reject'` to reject them.
:::

## Request data

NestJS creates a request-scoped provider again for each request, along with everything that depends on it. On busy routes, keep the user or the tenant in `AsyncLocalStorage` instead: see [Async local storage](https://docs.nestjs.com/recipes/async-local-storage). With `nestjs-cls`, gateways need `ClsInterceptor`, because middleware does not run for messages.

## In the application

- Apply middleware that queries a store, such as a session, only to the routes that need it.
- Return a small response as an object or a string, not as a generator or a `StreamableFile`.
- To send one message to many clients, call [`broadcast()` or `publish()`](/websockets/gateways/#broadcasting) instead of looping over them.

## Outside the application

- Let the [proxy](/http/proxies/#nginx) keep its connections to the application open, and compress there.
- If the application serves HTTPS itself, use an ECDSA certificate instead of RSA.
- When one core is fully loaded, start [more processes](/production/deployment/#several-processes).
