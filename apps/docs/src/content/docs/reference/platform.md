---
title: '@nestjs-bun/platform'
searchTitle: "@nestjs-bun/platform API reference"
description: Options and defaults of BunAdapter, the NestJS HTTP adapter for Bun, along with its body parsers, views and errors.
---

Pass a `BunAdapter` to `NestFactory.create()` as the second argument. It takes its own options, while NestJS options such as `rawBody` go into the third argument:

```ts file="http-adapter/options.ts" region="options" title="main.ts"

```

The application fails to start if you pass an unknown option or an invalid value. You create the adapter before NestJS starts, when `ConfigService` is not available yet. Read values from `process.env` instead.

## `BunAdapterOptions`

| Option              | Type                                        | Default   | What it does                                                                                                                                                             |
| ------------------- | ------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `trustProxy`        | `boolean`, `string`, `string[]`, `function` | `false`   | The proxies whose headers set `request.ip`. `true` is dangerous: see [Proxies](/http/proxies/)                                                                           |
| `querystringParser` | `(query: string) => object`                 | flat keys | Parses the query string into `request.query`: see [Query strings](/http/body-parsing/#query-strings)                                                                     |
| `idleTimeout`       | `number`                                    | `10_000`  | How long a connection may stay idle. From 1000 to 255,000, or `0` for no limit                                                                                           |
| `bodyTimeout`       | `number`                                    | `60_000`  | How long a parsed body may take to arrive, or each part of a body that is read as a stream. Same range as `idleTimeout`                                                  |
| `shutdownTimeout`   | `number`                                    | `10_000`  | How long `app.close()` waits for requests in progress. `Infinity` waits for all of them                                                                                  |
| `maxParamLength`    | `number`                                    | `100`     | The maximum length of a route parameter, in characters. A longer one gets a 414                                                                                          |
| `maxPathSegments`   | `number`                                    | `32`      | The maximum number of segments in a path, from 1 to 99. A deeper path gets a 404                                                                                         |
| `platformType`      | `'node'`, `'express'` or `'bun'`            | `'node'`  | The platform name that NestJS reports to packages. Some older ones only recognize `'express'`                                                                            |
| `fastRoutes`        | `boolean`                                   | `true`    | Uses the faster way to run routes. With `false`, responses stay the same but requests take longer. Only turn it off to find out whether a problem comes from the adapter |

All times are in milliseconds. `idleTimeout` and `bodyTimeout` are rounded up to whole seconds. [Limits and timeouts](/production/limits-and-timeouts/) explains when to change which.

## `NestBunApplication`

This is the type of `app`. `NestFactory.create()` returns it when you pass a `BunAdapter`. You only have to write it out for a variable or a function that you declare. It adds these methods to `INestApplication`:

| Method                            | What it does                                                                                   |
| --------------------------------- | ---------------------------------------------------------------------------------------------- |
| `useBodyParser(type, options?)`   | Adds a [body parser](#body-parsers), or replaces the default one of the same type              |
| `useStaticAssets(path, options?)` | Serves [a folder](/http/sending-files/#a-folder)                                               |
| `setViewEngine(engine)`           | Sets the engine for [views](#views)                                                            |
| `setBaseViewsDir(folders)`        | Sets the folder for views, or several folders                                                  |
| `setLocal(name, value)`           | Makes a value available in every view. Returns the adapter, so put it last in a chain of calls |
| `inject(request)`                 | Handles a request without opening a port: see [Testing](/testing/)                             |

`inject()` takes `InjectOptions`, with the same names as in `light-my-request`: `url` or `path`, `method`, `query`, `headers`, `cookies`, `payload` or `body`, `authority`, `remoteAddress` and `autoStart`.

### `BunListenOptions`

`app.listen(3000)` accepts connections on all addresses. `app.listen(3000, '127.0.0.1')` only accepts them from the same machine, and `app.listen('/run/cats.sock')` opens a [Unix socket](/http/proxies/). For more control, pass an object:

| Option      | Type                 | Default       | What it does                                                                     |
| ----------- | -------------------- | ------------- | -------------------------------------------------------------------------------- |
| `port`      | `number` or `string` | any free port | The port. `0` also means any free port                                           |
| `host`      | `string`             | all addresses | The address to listen on                                                         |
| `path`      | `string`             | none          | A Unix socket. Only used if there is no `port`                                   |
| `reusePort` | `boolean`            | `false`       | Lets several processes share the port: see [Deployment](/production/deployment/) |
| `ipv6Only`  | `boolean`            | `false`       | Rejects IPv4 clients when listening on an IPv6 address                           |
| `backlog`   | `number`             | none          | Has no effect. It exists for code written for Node.js                            |

The application fails to start when `PORT` is set to something other than a number. The exception is a value with a `/` in it, which is used as a socket path.

### Routes on the adapter

`app.getHttpAdapter()` has `get()`, `post()`, `put()`, `patch()`, `delete()`, `head()`, `options()` and `all()` for adding routes outside of controllers.

Guards, pipes, interceptors and `consumer.apply()` do not run for these routes. Check the client in the handler itself, or in middleware that you add with [`app.use()`](/middleware/#paths) before the route.

## Body parsers

JSON and forms are parsed by default. To change those parsers or add another, call `app.useBodyParser(type, options)`, as described in [Body parsing](/http/body-parsing/).

| Type           | Content type                        | Result                   |
| -------------- | ----------------------------------- | ------------------------ |
| `'json'`       | `application/json`                  | an object or an array    |
| `'urlencoded'` | `application/x-www-form-urlencoded` | an object with flat keys |
| `'text'`       | `text/plain`                        | a string                 |
| `'raw'`        | `application/octet-stream`          | a `Buffer`               |

### `BunBodyParserOptions`

Every parser takes these options:

| Option    | Type                               | Default             | What it does                                                                                   |
| --------- | ---------------------------------- | ------------------- | ---------------------------------------------------------------------------------------------- |
| `limit`   | `number` or `string`               | `'100kb'`           | The maximum body size after decompression, in bytes or as a string such as `'1mb'`             |
| `type`    | `string`, `string[]` or `function` | see the table above | The media types to parse: `'text/csv'`, `'text/*'`, `'+json'`, or `(request) => boolean`       |
| `inflate` | `boolean`                          | `true`              | Accepts bodies compressed with `gzip`, `deflate`, `br` or `zstd`. With `false`, they get a 415 |

### `BunJsonParserOptions`

| Option    | Type       | Default | What it does                                                                           |
| --------- | ---------- | ------- | -------------------------------------------------------------------------------------- |
| `strict`  | `boolean`  | `true`  | Accepts only objects and arrays. With `false`, a bare string or number is accepted too |
| `reviver` | `function` | none    | The second argument of `JSON.parse()`                                                  |

### `BunUrlencodedParserOptions`

| Option                     | Type                        | Default   | What it does                                                                     |
| -------------------------- | --------------------------- | --------- | -------------------------------------------------------------------------------- |
| `parser`                   | `(text: string) => unknown` | flat keys | Your own function for parsing forms, such as `parse` from `qs`                   |
| `parameterLimit`           | `number`                    | `1000`    | The maximum number of fields in a form. A form with more gets a 413              |
| `defaultCharset`           | `string`                    | `'utf-8'` | The charset for forms that do not specify one. The alternative is `'iso-8859-1'` |
| `charsetSentinel`          | `boolean`                   | `false`   | Lets a `utf8` field, as sent by Rails, determine the charset                     |
| `interpretNumericEntities` | `boolean`                   | `false`   | Reads `&#9786;` as a character in `iso-8859-1` forms                             |
| `extended`                 | `boolean`                   | `false`   | With `true`, the application fails to start. Set `parser` instead                |

### `BunTextParserOptions`

| Option           | Type     | Default   | What it does                                   |
| ---------------- | -------- | --------- | ---------------------------------------------- |
| `defaultCharset` | `string` | `'utf-8'` | The charset for bodies that do not specify one |

## Views

Views work as described in the Nest chapter [Model-View-Controller](https://docs.nestjs.com/http/mvc), but only with `@Render()`, because there is no `response.render()`. Install an engine and pass its name, as in `app.setViewEngine('hbs')`. You can use `ejs`, `hbs`, `handlebars`, `pug` and `eta` this way, while `nunjucks` needs [a function](#nunjucks). Register partials with the engine itself: `hbs.registerPartials(folder)`, or `handlebars.registerPartial(name, text)`.

A view gets its data from `defaultContext`, `app.setLocal()`, `response.locals` and the handler. When the same name comes from more than one of them, the later one in this list wins.

:::danger[Warning]
Never return a whole query or body as the data for a view. Many engines read their own options from the data, so a client could choose the layout with `?layout=other`.
:::

Do not send the `exception.message` of a failed view to clients either, because `ejs` includes the view's path and some of its lines.

### `BunViewOptions`

Instead of a name, you can pass these options to `setViewEngine()`. Each call replaces the options from the previous one, except for the folders.

| Option           | Type                   | Default                              | What it does                                                                               |
| ---------------- | ---------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------ |
| `engine`         | `object`               | required                             | The engine under its name, such as `{ ejs }`                                               |
| `root`           | `string` or `string[]` | `'views'`                            | The folder with the views, or several folders. `templates` is another name for this option |
| `viewExt`        | `string`               | the engine's name                    | The file extension. For handlebars it defaults to `hbs`, for nunjucks to `njk`             |
| `defaultContext` | `object`               | none                                 | Values available in every view                                                             |
| `options`        | `object`               | none                                 | Passed to the engine                                                                       |
| `production`     | `boolean`              | `true` if `NODE_ENV` is `production` | Caches compiled views, so you have to restart after changing a file                        |

### Nunjucks

With `setViewEngine('nunjucks')`, the application fails to start. Pass a function that calls `done` instead. Keep `autoescape` on, or user data ends up as HTML in your page:

```ts file="http/views/src/options.ts" region="nunjucks" title="main.ts" {4,15}

```

## The server

`app.getHttpServer()` returns a `BunHttpServer`, which uses the same names as `node:http`. You can change `keepAliveTimeout`, which corresponds to `idleTimeout`, and `requestTimeout`, which corresponds to `bodyTimeout`. Setting `maxConnections` or `maxRequestsPerSocket` throws, because Bun has no such limits. Set them in the proxy instead. Listeners for `connection` are never called.

## Errors

The package exports the errors below. Unless your code catches them, the client gets a 500. Any other name in the log points to a mistake in the code, and its message says what to change: see [Common errors](/common-errors/).

| Error                      | `code`                                                  | When it occurs                                                                                                                                                                         |
| -------------------------- | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `InvalidHeaderValueError`  | `ERR_INVALID_CHAR` or `ERR_HTTP_INVALID_HEADER_VALUE`   | A header value is missing or contains a character that HTTP does not allow                                                                                                             |
| `InvalidCookieError`       | none                                                    | A name, value or option would break the cookie, or a signed cookie has no secret                                                                                                       |
| `ResponseAlreadySentError` | `ERR_HTTP_HEADERS_SENT` or `ERR_STREAM_WRITE_AFTER_END` | A second response, a header set after the response, or a late `write()`                                                                                                                |
| `ViewError`                | none                                                    | There is no engine, or the view does not exist. Also thrown when a view fails with an HTTP error, with the original in `cause`. Other errors from the engine are passed on as they are |
| `GatewayPortError`         | none                                                    | A gateway's own port cannot be opened. `port` is its number                                                                                                                            |

### `SendFileError`

`response.sendFile()` passes this error to its callback. `statusCode` and `status` both hold the status for the client, such as 404, and `code` is the file system's error code, such as `ENOENT`. To find out whether the path led to a folder, call `SendFileError.isDirectory(error)`, which compares the code with `SendFileError.directoryCode`. `expose` is `false`, because the `cause` may contain a path on the server.

Without a callback, exception filters get an `HttpException` with the `SendFileError` as its `cause`. There are two exceptions: for a folder, the `HttpException` has no `cause`, and for a 500, the filters get the `SendFileError` itself.
