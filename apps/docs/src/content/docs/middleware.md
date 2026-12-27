---
title: Middleware
searchTitle: Express middleware in NestJS on Bun
description: How Express middleware runs with NestJS on Bun, in which order, which requests never reach it, and how to allow other origins with CORS.
---

Middleware written for Express runs on `BunAdapter` unchanged, whether you add it with `app.use()` or `consumer.apply()`:

```ts file="middleware/main.ts" {11}

```

You can also mount an Express `Router`, but not a whole Express application: with `app.use('/admin', express())`, your application fails to start. [Package compatibility](/package-compatibility/) lists the packages we've tried.

## Order

A request goes through these steps:

1. `app.enableCsrfProtection()` and `app.useSecurityHeaders()`, wherever you call them
2. `app.use()`, `app.enableCors()` and `app.useBodyParser()`, in the order you call them
3. the default parsers for JSON and forms
4. `consumer.apply()`
5. guards, interceptors and pipes, then the handler

This is why `request.body` is `undefined` in `app.use()`. For middleware that needs the body, call `app.useBodyParser('json')` first, or bind it with `consumer.apply()`.

A proxy such as `http-proxy-middleware` needs the opposite, because it forwards the unread body. Add it with `app.use('/legacy', proxy)` before any call to `app.useBodyParser()`. After a parser, or in `consumer.apply()`, every POST with JSON or a form hangs until the proxy gives up.

Some requests are refused before any middleware runs: those with a path that starts with `//`, contains dot segments or has a broken escape. The responses to them do not have the headers from `helmet` and CORS.

## Paths

- Paths are case-sensitive and include everything below them. `app.use('/admin', check)` runs for `/admin/cats`, but not for `/Admin`.
- `forRoutes('*path')` doesn't match `/`. Write `'{*path}'` to include it.
- Routes that you add through `app.getHttpAdapter()` come before all controllers. Guards and `consumer.apply()` don't run for them. Only middleware that you add with `app.use()` before the route does.
- The Swagger pages are such routes. Call `app.use(['/docs', '/docs-json', '/docs-yaml'], check)` before `SwaggerModule.setup('docs', ...)`. With `/docs` alone, the other two stay open. With `useGlobalPrefix`, put the prefix in front of all three.

## Errors

When middleware throws an error or passes it to `next(error)`, the error reaches your [exception filters](https://docs.nestjs.com/exception-filters). Middleware with four arguments sees it first, but only if the error comes from middleware that was added earlier. It never gets errors from guards and handlers. Pass the error on with `next(error)`, because `next()` without it lets the request continue to its route.

## CORS

`app.enableCors()` works as in the Nest chapter [CORS](https://docs.nestjs.com/security/cors) and doesn't need a package. Without options it allows every origin. The combination of `origin: true` and `credentials: true` lets any site read a signed-in user's data.

Call `app.enableCors()` before any middleware that may refuse a request. A check that runs first answers a preflight with a `401`, because a preflight carries no cookies and no token.

| What you see                         | Why                                                                                      |
| ------------------------------------ | ---------------------------------------------------------------------------------------- |
| The application fails to start       | You wrote `enableCors(true)` or misspelled an option.                                    |
| No CORS header at all                | `origin` is `undefined`, for example because a variable is missing. That turns CORS off. |
| No header for an origin on your list | It ends with a slash. Browsers send origins without one.                                 |
| A `403` without a CORS header        | The CSRF check refused the request. It always runs before CORS.                          |

CORS does not restrict WebSockets. [Authentication](/websockets/authentication/) explains which pages may connect.
