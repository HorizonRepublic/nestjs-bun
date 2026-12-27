# Moving an application to Bun

How to move a Nest application from `platform-express`, `platform-fastify` or `platform-node`. Controllers, providers, guards, pipes, interceptors, filters and modules stay as they are. What changes is the start, the types of requests and responses, and code that uses the platform itself.

## 1. Bring Nest and Bun up to date

Move to NestJS 12.7 or newer first, on the platform you have, and let the tests pass there. Then run the same application with Bun 1.5 or newer: `bun src/main.ts`. Problems of these two steps have nothing to do with the adapter, and are easier to find one at a time.

`tsconfig.json` needs `experimentalDecorators` and `emitDecoratorMetadata`, which a Nest project has already. Before the first start, run `tsc --noEmit --isolatedModules --module preserve --moduleResolution bundler`: Bun compiles each file on its own, so an interface or a type in the signature of a decorated method or in a constructor needs `import type`. Usual cases are `Request` of Express and `RawBodyRequest` of Nest. `tsc` lists them all, while Bun stops at the first with `Export named 'RawBodyRequest' not found in module`:

```diff
-import { Controller, Post, RawBodyRequest, Req } from '@nestjs/common';
-import { Request } from 'express';
+import { Controller, Post, type RawBodyRequest, Req } from '@nestjs/common';
+import type { Request } from 'express';
```

With Socket.IO and `ioredis`, wait until both clients are ready before `app.listen()`, or messages between processes get lost without an error: see [the example](../notes/socket-io.md#your-own-adapter).

### What Bun does differently

- **It reads `.env` files itself**, before Nest does: `.env`, `.env.local` and that of `NODE_ENV`. `@nestjs/config` takes their values for those of the shell, so `envFilePath` loses against them, and `PASSWORD=pa$word` becomes `pa`, as Bun fills in `$word`. Start with `bun --no-env-file src/main.ts`, or write `env = false` in `bunfig.toml`.
- **It looks for `tsconfig.json` in the folder where it starts**, not beside the file. From elsewhere, as in a monorepo or a service of systemd, the start fails with `undefined is not an object (evaluating 'descriptor.value')`. Use `bun --cwd=apps/api src/main.ts`.
- **Files are ES modules.** Two entities that name each other fail with `Cannot access 'User' before initialization` in a project that was compiled to CommonJS. Write `author: Relation<User>` with TypeORM, `Rel<User>` with MikroORM, and `import type` for both.
- **Enums stay texts in parameters.** `@Query('level') level: Level` gives `'2'` for a numeric enum, as Bun does not tell Nest that it is a number. Write `@Query('level', ParseIntPipe)`, and `@Type(() => Number)` in a DTO.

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

The second argument matters: without it Nest starts its Express adapter without a word, when that is installed. `app.getHttpAdapter().constructor.name` tells which one runs. In tests, pass it to `moduleRef.createNestApplication(new BunAdapter())`.

Options of the adapter are needed before Nest starts, so read them from `process.env`, not from `ConfigService`. A function such as `createAdapter()` that `main.ts` and the tests share keeps them equal.

There is no build step any more:

| Script       | Before               | After                     |
| ------------ | -------------------- | ------------------------- |
| `start`      | `nest start`         | `bun src/main.ts`         |
| `start:dev`  | `nest start --watch` | `bun --watch src/main.ts` |
| `start:prod` | `node dist/main`     | `bun src/main.ts`         |
| `build`      | `nest build`         | `tsc --noEmit`            |

The plugins of `@nestjs/swagger` and `@nestjs/graphql` in `nest-cli.json` run inside `nest build`, so `bun src/main.ts` goes without them: the documentation of a DTO is then empty where it has no decorators. To keep them, start with `nest start --exec bun`, also with `--watch`, or run what is built: `nest build && bun dist/main.js`.

Options of `NestFactory.create()` such as `cors`, `bodyParser`, `rawBody` and `logger` work as before. Of `httpsOptions` Bun knows the usual ones, such as `key`, `cert` and `ca`, but no `pfx` and no `SNICallback`: [HTTPS](../notes/https.md).

## 3. Change the types

| Before                                             | After                |
| -------------------------------------------------- | -------------------- |
| `NestExpressApplication`, `NestFastifyApplication` | `NestBunApplication` |
| `Request` of Express, `FastifyRequest`             | `BunHttpRequest`     |
| `Response` of Express, `FastifyReply`              | `BunHttpResponse`    |

The last two are classes, so Nest's metadata can name them, with `import` as with `import type`. `NextFunction` comes from `@nestjs-bun/platform` too, and `request.body` is `unknown`, not `any`: say what it is, or let `@Body()` do it.

Change all types first: `tsc --noEmit` then lists every method of Express that is missing. Your own fields on the request, declared for Express before, are declared like this:

```ts
import type { User } from './user.ts'; // without an import, the file would declare the package anew

declare module '@nestjs-bun/platform' {
  interface BunHttpRequest {
    user?: User;
  }
}
```

## 4. Look for code that uses the platform

Search the project for `@Req()`, `@Res()`, `app.use(`, `getHttpAdapter()` and `getInstance()`.

**From Express.** The request and the response have what Node gives, and these of Express:

| Works                                                                                                                                                                     | Is not there; write instead                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `req.get()`, `header()`, `is()`, `query`, `params`, `body`, `ip`, `ips`, `protocol`, `secure`, `hostname`, `path`, `originalUrl`                                          | `req.accepts()` and its kind: the `accepts` package takes the request. `req.host`, `subdomains`, `xhr`, `fresh`, `range()`: read the header                                                                                                                                                                                                                        |
| `res.status()`, `send()`, `json()`, `sendStatus()`, `sendFile()`, `redirect()`, `cookie()`, `clearCookie()`, `set()`, `header()`, `append()`, `get()`, `type()`, `locals` | `res.render()`: `@Render()`. `res.download()` and `attachment()`: set `Content-Disposition`, see below. `res.location()`: `set('Location', encodeUrl(url))` with the `encodeurl` package, as Express does itself. `res.links()` and `vary()`: `append()`, which keeps what is there, such as the `Vary: Origin` of CORS. `res.jsonp()`, `format()`: write them out |

- `app.set('trust proxy', 1)` becomes `new BunAdapter({ trustProxy: '10.0.0.0/8' })`: name the addresses. When you do not know them, `(_address, hop) => hop < 1` counts proxies as Express does with `1`; use it only where nobody can reach the application past the proxy. See [Behind a proxy](../notes/proxies.md).
- `app.set('query parser', 'extended')` becomes the `querystringParser` option. Without it `?user[name]=John` stays flat. See [Query strings](../notes/query-strings.md).
- **Forms are flat too**, while Express nests them without being asked: `app.useBodyParser('urlencoded', { parser: (text) => qs.parse(text) })`, see [Forms](../notes/forms.md).
- `res.download(path, name)` becomes `sendFile()` with a header. The `content-disposition` package writes names with any letters:

  ```ts
  import { create } from 'content-disposition';

  response.sendFile(file, { root: uploads, headers: { 'Content-Disposition': create(name) } });
  ```

  For an answer that you write yourself, such as a CSV, `response.setHeader('Content-Disposition', ...)` does.

- An Express application cannot be mounted: turn its routes into controllers. A `Router` can, by `app.use('/path', router)`, as long as its handlers need only what the table above lists.

**From Fastify.** Hooks, decorators and plugins (`app.register()`) have no counterpart: use middleware, guards and interceptors of Nest. `reply.code()` is `response.status()`, and `request.raw` is the request itself. `@RouteSchema()` and `@RouteConstraints()` do nothing here, which a warning at the start tells with their routes: a response schema no longer leaves fields out of answers, so do that in the handler or with `ClassSerializerInterceptor`.

**From `platform-node`.** Little changes; what may be noticed is in [Differences from Node](../notes/node-differences.md).

## 5. Middleware

Functions `(req, res, next)` run as before, with `app.use()` and `consumer.apply()`, also with four arguments for errors. We run `compression` and Passport against the adapter on every pull request. Middleware protects only what is added after it; Swagger is the usual surprise: [Order of middleware](../notes/middleware-order.md).

- **CORS**: use `app.enableCors()`, not the `cors` package. Its types take fewer mistakes: a list of origins has to be a plain array, not `readonly`.
- **Bodies**: `app.useBodyParser('json', { limit: '1mb' })` instead of `express.json()`.
- **Compression** hides files from Bun, so they go out without a `Content-Length`, and a `StreamableFile` answers no ranges. Leave out the routes with files: `consumer.apply(compression()).exclude('files/*path').forRoutes('*path')`.
- **Uploads**: `FileInterceptor` and the others of `@nestjs/platform-express` work, so keep that package and `multer` for them.

## 6. What Nest packages need

More than a hundred packages, and what some of them need, are listed in [Packages of the ecosystem](../notes/ecosystem.md).

| Package                                                                                                | What to do                                                                                                      |
| ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `@nestjs/swagger`, `@nestjs/passport`, `@nestjs/throttler`, `@nestjs/terminus`, `@nestjs/serve-static` | nothing                                                                                                         |
| `@nestjs/graphql` with Apollo                                                                          | install `@as-integrations/express5`; for subscriptions see [Integrations](../notes/integrations.md)             |
| `@nestjs/platform-ws`                                                                                  | `@nestjs-bun/platform-ws`, see [WebSockets](../notes/websockets.md#coming-from-wsadapter)                       |
| `@nestjs/platform-socket.io`                                                                           | keep it, and add `@nestjs-bun/platform-socket.io`, see [Socket.IO](../notes/socket-io.md#coming-from-ioadapter) |

A package that asks Nest for the name of the platform is told `node`. For one that knows only `express`, set `new BunAdapter({ platformType: 'express' })`.

## 7. Behaviour to test

- **Limits.** A body above 100 KB gets a 413, as on Express. New are the limits on paths: a parameter above 100 characters is a 414, so raise `maxParamLength` for tokens in links; more than 32 segments are a 404, see `maxPathSegments`. New are the time limits too: 10 seconds for a silent client, 60 for a body, 10 for running requests after `app.close()`. `server.setTimeout()` works; `maxConnections` throws, as Bun has no such limit. See [Limits and timeouts](../notes/limits.md).
- **The order of routes.** Of two routes for one path the more specific one wins, as on `platform-node`; Express takes the first. With `@Get(':id')` before `@Get('me')`, Express answers `/me` with the first, we with the second, which may have other guards. While you are on Express, `routeConflictPolicy: { shadow: 'warn' }` in `NestFactory.create()` lists such pairs.
- **Paths are case-sensitive**, as on `platform-node`: `/API/Products` is a 404 when the route is `/api/products`. Express finds it.
- **No `ETag` on what handlers return**, so no 304 either. Express adds one to JSON and texts; set it yourself, or let the proxy do it. Files have theirs.
- **Texts are `text/plain`**, also a 404 outside of the global prefix; Express says `text/html`. Set the type for HTML.
- **A `__proto__` key in a JSON body** is a 400, and the texts of the 400 for broken bodies are other ones.
- **Refused before any middleware**: a path with `//` at its start, dot segments or a broken escape. Such answers have no headers of `helmet` or CORS.
- **Bodies after the answer.** Bun drops what has not been read, so read a body to its end before you reply.
- **Gateways refuse pages of other hosts.** Add your frontend to `allowedOrigins`, or to `cors` for Socket.IO.
- **JSON.** A `toJSON()` that changes other fields of the same object comes too late: they have been read by then.
- **Files.** `StreamableFile` of `createReadStream()` answers ranges by itself, but not behind `compression`. See [Files](../notes/files.md).

## 8. Tests

`supertest` with `app.getHttpServer()` works. `app.inject()` answers without a port: [Testing without a server](../notes/testing.md). The adapter starts on Bun alone, so run Jest with `bunx --bun jest` and Vitest with `bunx --bun vitest run`, or move from Jest to `bun test`, which knows `describe`, `it`, `expect` and `jest.fn()`.

**`bun test` does not find Nest's `*.e2e-spec.ts`**, and says nothing about it: it looks for `.spec`, `_spec`, `.test` and `_test` before the extension. Name the files, or rename them to `*.e2e.spec.ts`, and check that as many tests run as before:

```sh
bun test ./test/*.e2e-spec.ts
```

| Jest                               | `bun test`                                                      |
| ---------------------------------- | --------------------------------------------------------------- |
| `setupFiles`                       | `--preload ./test/setup.ts`                                     |
| `testTimeout`                      | `--timeout 20000`; 5 seconds by default                         |
| modules of each file by themselves | `--isolate`                                                     |
| `@types/jest`                      | `@types/bun`, with `"types": ["bun", "bun-types/test-globals"]` |

## When something does not work

Turn the fast routes off to see whether they are the reason: `new BunAdapter({ fastRoutes: false })`. If that helps, please open an issue. Limits that come from Bun itself are listed in [What comes from Bun](../notes/bun.md).
