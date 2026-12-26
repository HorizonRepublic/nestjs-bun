# Moving an application to Bun

How to move a Nest application from `platform-express`, `platform-fastify` or `platform-node`. Controllers, providers, guards, pipes, interceptors, filters and modules stay as they are. What changes is the start, the types of requests and responses, and code that uses the platform itself.

## 1. Bring Nest and Bun up to date

Move to NestJS 12.7 or newer first, on the platform you have, and let the tests pass there. Then run the same application with Bun 1.5 or newer: `bun src/main.ts`. Problems of these two steps have nothing to do with the adapter, and are easier to find one at a time.

`tsconfig.json` needs `experimentalDecorators` and `emitDecoratorMetadata`, which a Nest project has already.

## 2. Change the start

```sh
bun add @nestjs-bun/platform
```

```diff
-import type { NestExpressApplication } from '@nestjs/platform-express';
+import { BunAdapter } from '@nestjs-bun/platform';
+import type { NestBunApplication } from '@nestjs-bun/platform';

-const app = await NestFactory.create<NestExpressApplication>(AppModule);
+const app = await NestFactory.create<NestBunApplication>(AppModule, new BunAdapter());
```

The second argument matters: without it Nest loads its Express adapter, when that is installed. In tests, pass it to `moduleRef.createNestApplication(new BunAdapter())`.

Options of `NestFactory.create()` such as `cors`, `bodyParser`, `rawBody`, `httpsOptions` and `logger` work as before.

## 3. Change the types

| Before                                             | After                |
| -------------------------------------------------- | -------------------- |
| `NestExpressApplication`, `NestFastifyApplication` | `NestBunApplication` |
| `Request` of Express, `FastifyRequest`             | `BunHttpRequest`     |
| `Response` of Express, `FastifyReply`              | `BunHttpResponse`    |

The last two are classes, so Nest's metadata can name them, with `import` as with `import type`.

## 4. Look for code that uses the platform

Search the project for `@Req()`, `@Res()`, `app.use(`, `getHttpAdapter()` and `getInstance()`.

**From Express.** The request and the response have what Node gives, and these of Express:

| Works                                                                                                                                                                     | Is not there; write instead                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `req.get()`, `header()`, `is()`, `query`, `params`, `body`, `ip`, `ips`, `protocol`, `secure`, `hostname`, `path`, `originalUrl`                                          | `req.accepts()` and its kind: the `accepts` package takes the request. `req.host`, `subdomains`, `xhr`, `fresh`, `range()`: read the header                                                              |
| `res.status()`, `send()`, `json()`, `sendStatus()`, `sendFile()`, `redirect()`, `cookie()`, `clearCookie()`, `set()`, `header()`, `append()`, `get()`, `type()`, `locals` | `res.render()`: `@Render()`. `res.download()` and `attachment()`: `sendFile()` with `Content-Disposition` set. `res.location()`, `links()`, `vary()`: `set()`. `res.jsonp()`, `format()`: write them out |

- `app.set('trust proxy', 1)` becomes `new BunAdapter({ trustProxy: '10.0.0.0/8' })`: name the addresses, not a number. See [Behind a proxy](../notes/proxies.md).
- `app.set('query parser', 'extended')` becomes the `querystringParser` option. Without it `?user[name]=John` stays flat. See [Query strings](../notes/query-strings.md) and, for bodies, [Forms](../notes/forms.md).
- An Express application or `Router` cannot be mounted: turn its routes into controllers.

**From Fastify.** Hooks, decorators and plugins (`app.register()`) have no counterpart: use middleware, guards and interceptors of Nest. `reply.code()` is `response.status()`, and `request.raw` is the request itself.

**From `platform-node`.** Little changes; what may be noticed is in [Differences from Node](../notes/node-differences.md).

## 5. Middleware

Functions `(req, res, next)` run as before, with `app.use()` and `consumer.apply()`, also with four arguments for errors. We run `compression` and Passport against the adapter on every pull request. Middleware protects only what is added after it; Swagger is the usual surprise: [Order of middleware](../notes/middleware-order.md).

- **CORS**: use `app.enableCors()`, not the `cors` package. Its types take fewer mistakes: a list of origins has to be a plain array, not `readonly`.
- **Bodies**: `app.useBodyParser('json', { limit: '1mb' })` instead of `express.json()`.
- **Uploads**: `FileInterceptor` and the others of `@nestjs/platform-express` work, so keep that package and `multer` for them.

## 6. What Nest packages need

| Package                                                                        | What to do                                                                                                      |
| ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `@nestjs/swagger`, `@nestjs/passport`, `@nestjs/throttler`, `@nestjs/terminus` | nothing                                                                                                         |
| `@nestjs/graphql` with Apollo                                                  | install `@as-integrations/express5`; for subscriptions see [Integrations](../notes/integrations.md)             |
| `@nestjs/platform-ws`                                                          | `@nestjs-bun/platform-ws`, see [WebSockets](../notes/websockets.md#coming-from-wsadapter)                       |
| `@nestjs/platform-socket.io`                                                   | keep it, and add `@nestjs-bun/platform-socket.io`, see [Socket.IO](../notes/socket-io.md#coming-from-ioadapter) |
| `@nestjs/serve-static`                                                         | `app.useStaticAssets()`, see [Static files](../notes/static-files.md)                                           |

A package that asks Nest for the name of the platform is told `node`. For one that knows only `express`, set `new BunAdapter({ platformType: 'express' })`.

## 7. Behaviour to test

- **Limits.** A body above 100 KB gets a 413, as on Express. New are the time limits: 10 seconds for a silent client, 60 for a body, 10 for running requests after `app.close()`. See [Limits and timeouts](../notes/limits.md).
- **Bodies after the answer.** Bun drops what has not been read, so read a body to its end before you reply.
- **Gateways refuse pages of other hosts.** Add your frontend to `allowedOrigins`, or to `cors` for Socket.IO.
- **JSON.** A `toJSON()` that changes other fields of the same object comes too late: they have been read by then.
- **Files.** `StreamableFile` of `createReadStream()` answers ranges by itself. See [Files](../notes/files.md).

## 8. Tests

`supertest` with `app.getHttpServer()` works. `app.inject()` answers without a port: [Testing without a server](../notes/testing.md). Jest runs on Node.js, where the adapter cannot start, so run the tests with `bun test`, which knows `describe`, `it`, `expect` and `jest.fn()`.

## When something does not work

Turn the fast routes off to see whether they are the reason: `new BunAdapter({ fastRoutes: false })`. If that helps, please open an issue. Limits that come from Bun itself are listed in [What comes from Bun](../notes/bun.md).
