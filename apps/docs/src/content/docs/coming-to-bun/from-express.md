---
title: From Express
searchTitle: Migrate NestJS from Express to Bun
description: How to move a NestJS application from Express to Bun, what to replace, and what changes without an error.
---

To move from Express, you change `main.ts` and the code that talks to Express directly. The rest stays. Some responses change without an error, though. To catch those, first write tests that only use the application's URL, and run them before and after the move.

Move in three steps, and test after each one. Release the third step separately, so that you can [go back](#going-back):

1. Update to NestJS 12.7 or newer while you're still on Express. The [migration guide](https://docs.nestjs.com/migration-guide) covers this.
2. Run the same application on Bun, still with Express: `bun src/main.ts`, and `bun test` for the [tests](/testing/). [Running on Bun](/running-on-bun/) and [Common errors](/common-errors/) help when it doesn't start. `bun install` creates `bun.lock` from npm's lock file.
3. Install `@nestjs-bun/platform`, `qs` and `@types/qs`, and switch to the new adapter.

Put everything that belongs to the adapter into one file, because your tests need the same options:

```ts file="coming-to-bun/from-express/setup.ts" title="setup.ts" {7,12-14}

```

```ts file="coming-to-bun/from-express/main.ts" title="main.ts" {6,8}

```

`trustProxy` names the proxy whose headers set `request.ip`. `'loopback'` stands for a proxy on the same machine. [Name yours](/http/proxies/) if it runs elsewhere, and leave the option out if there is none.

The parser keeps nested form fields such as `owner[name]`. Do not drop `arrayLimit`: without it, a list of more than 20 values becomes an object, and no error tells you.

In tests, write `module.createNestApplication(createAdapter())` and call `setUp(app)`. Without the adapter, they [stay on Express](/testing/).

In a CommonJS project, keep your `bootstrap()` function and your imports as they are.

## Routes that overlap

On Express, the route declared first answers. On Bun, the more specific one does, whatever the order. With `@Get(':name')` before `@Get('export')`, Express never reaches the second handler, but Bun does.

Nest can find such pairs for you while you're still on Express. Pass the option `routeConflictPolicy: { shadow: 'warn' }` to `NestFactory.create()`.

:::danger[Warning]
A route that Express never reached starts answering on Bun, with its own guards or with none. Give it the guards it needs, or remove it.
:::

## What changes without an error

| On Express                                                                   | On Bun                                                                               | To keep the old behavior                                                |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| The first of two routes that match a path answers                            | The more specific one answers                                                        | [Check the pairs](#routes-that-overlap)                                 |
| Pages from any host may open a WebSocket                                     | Only pages from your own host, others get a 403                                      | Name the other hosts: see [Authentication](/websockets/authentication/) |
| A string that a handler returns or passes to `send()` is `text/html`         | It's `text/plain`                                                                    | `@Header('Content-Type', 'text/html')`, `response.type('html')`         |
| `owner[name]` in a form becomes a nested object                              | The field is called `'owner[name]'`                                                  | The parser in `setUp()`, as above                                       |
| `/CATS` matches the route `/cats` and its middleware                         | It matches neither                                                                   | Write paths the way the routes are written                              |
| Parameters can have any length                                               | Above 100 characters, you get a 414                                                  | `maxParamLength`, for example for tokens in links                       |
| Paths can have any depth                                                     | Above 32 segments, you get a 404                                                     | `maxPathSegments`                                                       |
| A slow client can take minutes                                               | It has 60 seconds to send a body. Otherwise it's cut off after 10 seconds of silence | `bodyTimeout`, `idleTimeout`                                            |
| `app.close()` waits for every request                                        | It waits for 10 seconds                                                              | `shutdownTimeout`                                                       |
| Responses have an `ETag`                                                     | Only files have one                                                                  | Set it yourself, or let the proxy do it                                 |
| `__proto__`, or `prototype` inside `constructor`, reaches you in a JSON body | The client gets a 400                                                                | Nothing, nobody sends it by accident                                    |

The limits and timeouts in the last column are options of [`BunAdapter`](/reference/platform/#bunadapteroptions).

## Changing the types

| On Express                                | On Bun, from `@nestjs-bun/platform`                                           |
| ----------------------------------------- | ----------------------------------------------------------------------------- |
| `NestExpressApplication`                  | `NestBunApplication`, or no type at all                                       |
| `Request`                                 | `BunHttpRequest`                                                              |
| `Response`                                | `BunHttpResponse`                                                             |
| `NextFunction`                            | `NextFunction`                                                                |
| `declare global { namespace Express {} }` | `declare module`: see [Adding a field](/request-and-response/#adding-a-field) |

Change the types first, and import them with `import type`. `bun check` then lists every Express method that's missing on Bun.

## Translating platform code

`request.get()`, `request.ip`, `response.locals`, `status()`, `json()`, `cookie()`, `redirect()` and `sendFile()` work as they do on Express. Replace these:

| On Express                                              | On Bun                                                                                    |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `app.set('trust proxy', 1)`                             | `trustProxy` with your proxies' addresses: see [Proxies](/http/proxies/)                  |
| `app.set('query parser', 'extended')`                   | the `querystringParser` option: see [Query strings](/http/body-parsing/#query-strings)    |
| `app.disable('x-powered-by')`                           | nothing: delete the line, because the header is never sent                                |
| `app.use(express.json({ limit: '1mb' }))`               | `app.useBodyParser('json', { limit: '1mb' })`                                             |
| `request.accepts()` and similar methods                 | `accepts(request as never).types()` from the `accepts` package                            |
| `request.host`, `subdomains`, `xhr`, `fresh`, `range()` | `request.hostname`, or read the header with `request.get()`                               |
| `response.render()`                                     | `@Render()`: see [Views](/reference/platform/#views)                                      |
| `response.download()`, `attachment()`                   | `sendFile()` with `Content-Disposition`: see [Sending files](/http/sending-files/)        |
| `response.location(url)`                                | `response.set('Location', encodeUrl(url))`, with `encodeUrl` from the `encodeurl` package |
| `response.vary()`, `links()`                            | `response.append('Vary', 'Accept')`                                                       |
| `response.format()`, `jsonp()`                          | no equivalent, write it yourself                                                          |
| `server.maxConnections = 100`                           | a limit in the proxy, because this line throws                                            |

You can still mount a `Router` with `app.use('/legacy', router)`, but not a whole Express application. Turn the routes of such an application into controllers. For uploads, keep `multer` and `@nestjs/platform-express` installed.

## Going back

To put the application back on Express, undo three things:

1. Make `createAdapter()` return an `ExpressAdapter` with your old settings, such as `adapter.set('trust proxy', 'loopback')`.
2. Remove the `useBodyParser('urlencoded')` call, or Express reads forms flat, without an error.
3. Change `BunIoAdapter` back to `IoAdapter`, and `BunWsAdapter` back to `WsAdapter`. Otherwise the application fails to start.

The result runs on Bun, and also on Node.js with `nest start`. You don't have to undo the rest: `import type`, `sendFile()` instead of `download()` and `Relation` in entities all work on Express too. So do the tests, except those that call `app.inject()`, which Express does not have.

## Details

- Some packages fail to start because they only support Express. [Package compatibility](/package-compatibility/#when-a-package-does-not-start) explains what to do.
- When a nested value has a `toJSON()` that changes a field next to it in the parent object, the response may still contain the old value, because the adapter has already read that field.
- For anything else that behaves differently, start the application once with `new BunAdapter({ fastRoutes: false })`. If that helps, please [open an issue](https://github.com/HorizonRepublic/nestjs-bun/issues).
