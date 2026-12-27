---
title: From Fastify
searchTitle: Migrate NestJS from Fastify to Bun
description: How to replace Fastify's plugins, hooks and route schemas when you move a NestJS application to Bun, and what changes without an error.
---

To move an application from `FastifyAdapter` to Bun, you replace what comes from Fastify itself: plugins, hooks and route schemas. Stay on Fastify if you need `@nestjs/mercurius`, or a plugin that has no equivalent [below](#plugins).

:::danger[Warning]
`BunAdapter` ignores `@RouteSchema()` and `@RouteConstraints()`, and the only sign of it is one line in the log at startup. Fields that a response schema used to remove, such as a `passwordHash`, are now sent to clients, and request bodies are no longer checked. Replace every one of these decorators.
:::

## Replacing schemas

Nest has its own decorators for both response and body schemas. They take any library that follows Standard Schema, here [Zod](https://zod.dev):

```ts file="coming-to-bun/from-fastify/cats.controller.ts" {18,25,32}

```

`@SerializeOptions()` sends only the fields in the schema. `@Body({ schema })` returns a 400 if the body doesn't match. Both need a global counterpart in `main.ts`, an interceptor for the first and a pipe for the second:

```ts file="coming-to-bun/from-fastify/main.ts" region="schemas" title="main.ts"

```

Change the rest of `main.ts` as described in [From Express](/coming-to-bun/from-express/).

## What changes without an error

| On Fastify                                          | On Bun                                        | To keep the old behavior                                                          |
| --------------------------------------------------- | --------------------------------------------- | --------------------------------------------------------------------------------- |
| `@RouteSchema()` shapes responses and checks bodies | It does nothing                               | `@SerializeOptions({ schema })`, `@Body({ schema })`                              |
| `@RouteConstraints()` limits a route                | It does nothing, and the route always answers | Check it in a guard, or use [versioning](https://docs.nestjs.com/http/versioning) |
| `setCookie()` adds `SameSite=Lax`                   | `cookie()` adds no `SameSite`                 | `sameSite: 'lax'`                                                                 |
| Pages from any host may open a WebSocket            | Only pages from your own host                 | Name the other hosts: see [Authentication](/websockets/authentication/)           |
| `@Param('*')` gives `'2026/Tom.jpg'`                | It gives `undefined`                          | `@Get('photos/*path')`, where `path` is an array                                  |
| A JSON body can be up to 1 MiB                      | Above 100 KB, it's a 413                      | `app.useBodyParser('json', { limit: '1mb' })`                                     |
| A `text/plain` body arrives as a string             | It is not parsed                              | `app.useBodyParser('text')`                                                       |
| An empty JSON body is a 400                         | It arrives as `{}`                            | Validate it with a schema                                                         |
| `return null` sends `null`                          | It sends an empty body                        | Return an object                                                                  |
| `/cats/` is a 404                                   | It answers like `/cats`                       | Usually nothing                                                                   |
| A connection can be idle for 72 seconds             | It's closed after 10                          | `idleTimeout`, set higher than in your load balancer                              |

## Translating platform code

| On Fastify                          | On Bun                                                    |
| ----------------------------------- | --------------------------------------------------------- |
| `FastifyRequest`, `FastifyReply`    | `BunHttpRequest`, `BunHttpResponse`                       |
| `request.raw`, `reply.raw`          | the request and the response themselves                   |
| `request.routeOptions.url`          | `request.route.path`                                      |
| `request.log`                       | Nest's `Logger`, or `nestjs-pino`                         |
| `reply.code(201)`                   | `response.status(201)`                                    |
| `reply.headers({ ... })`            | `response.set({ ... })`                                   |
| `reply.redirect(url, 301)`          | `response.redirect(301, url)`                             |
| `reply.setCookie()`                 | `response.cookie()`, with `maxAge` in milliseconds        |
| `addHook('onRequest')`              | [middleware](/middleware/)                                |
| `addHook('preHandler')`, `'onSend'` | a guard, an interceptor                                   |
| `decorateRequest()`                 | a [declared field](/request-and-response/#adding-a-field) |
| `new FastifyAdapter({ bodyLimit })` | `app.useBodyParser('json', { limit })`                    |

### Plugins

| Plugin                | On Bun                                                           |
| --------------------- | ---------------------------------------------------------------- |
| `@fastify/helmet`     | `helmet`                                                         |
| `@fastify/cookie`     | `@Cookies()` to read cookies, `response.cookie()` to set them    |
| `@fastify/session`    | [`express-session`](/request-and-response/#cookies-and-sessions) |
| `@fastify/cors`       | [`app.enableCors()`](/middleware/#cors)                          |
| `@fastify/compress`   | [`compression`](/http/sending-files/#compression), or your proxy |
| `@fastify/multipart`  | [`FileInterceptor`](/http/file-upload/)                          |
| `@fastify/static`     | [`app.useStaticAssets()`](/http/sending-files/#a-folder)         |
| `@fastify/view`       | [`app.setViewEngine()`](/reference/platform/#views)              |
| `@fastify/rate-limit` | `@nestjs/throttler`                                              |

## Finding what is left

```sh
grep -rE "platform-fastify|RouteSchema|RouteConstraints|@fastify/" src
```

A forgotten `@nestjs/platform-fastify` import still compiles while the package is installed. Once you remove the package, `bun check` finds the rest:

```sh
bun remove @nestjs/platform-fastify fastify
```
