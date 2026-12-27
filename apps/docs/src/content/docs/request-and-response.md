---
title: Request and response
searchTitle: Request and response in NestJS on Bun
description: The objects behind @Req() and @Res() on Bun, how to type them, where they differ from Express, and how cookies and sessions work.
---

`@Req()` gives you a `BunHttpRequest`, and `@Res()` a `BunHttpResponse`. Import both from `@nestjs-bun/platform` instead of `express`. They have the Node.js members, plus the Express ones that most code uses. [From Express](/coming-to-bun/from-express/#translating-platform-code) lists what's missing.

`request.body` is `unknown`, not `any`. Give it a type yourself, or let `@Body()` with a DTO do that.

## Adding a field

Guards and middleware leave their own fields on the request. Declare them once in your project:

```ts file="request-and-response/request-fields.ts" {7-9,15}

```

Only include the fields you have. `owner` stands for a field of your own, and Passport's `user` goes in the same place. `session` comes from `express-session`, and `SessionData` lists what you store in it. `signedCookies` comes from `cookie-parser`, and holds `false` for a cookie with a wrong signature.

The file needs at least one `import` or `export`. Without one, the declaration replaces the package's types.

## The request

| Member                       | What to know                                                                                              |
| ---------------------------- | --------------------------------------------------------------------------------------------------------- |
| `path`                       | Already decoded.                                                                                          |
| `route.path`                 | The route's path as you wrote it, such as `/cats/:name`.                                                  |
| `signal`                     | Fires when the client disconnects. Pass it on to stop the work: `fetch(url, { signal: request.signal })`. |
| `webRequest`                 | Bun's `Request`. Its body has already been read if a parser took it.                                      |
| `ip`, `protocol`, `hostname` | You can read them until the response emits `finish` or `close`. Copy them for later work.                 |
| `headers`                    | A header that the client sends twice arrives as one string, joined by a comma.                            |

When you read the body as a stream, read it to the end before you answer. Once you answer, Bun drops the unread part, and the stream fails with `RequestAbortedError`.

## The response

| Call                                                        | What happens                                                             |
| ----------------------------------------------------------- | ------------------------------------------------------------------------ |
| `send('text')`, `end('text')`                               | The string is sent as `text/plain`. For HTML, call `type('html')` first. |
| a second `send()` or `json()`, or a header after the answer | Throws `ResponseAlreadySentError`. A second `end()` does nothing.        |
| `status()` below 200 or above 599                           | The client gets a 500.                                                   |
| `getHeader(name)`                                           | Returns a string, or an array for `Set-Cookie` only.                     |
| `setTimeout(ms)`                                            | Cuts off a response that makes no progress for that long.                |

Bun does not send custom status texts, trailers or early hints: see [What Bun cannot do](/production/limits-and-timeouts/#what-bun-cannot-do).

To find out that a client has disconnected, listen for `close` on the response. On `request.socket`, `close` may come minutes later.

:::danger[Warning]
A `Buffer` that you pass to `response.write()` belongs to Bun until the callback runs, even if `write()` returned `true`. If you fill it with new data before that, one client gets another client's data.
:::

## Cookies and sessions

Cookies work as described in the Nest chapters [Cookies](https://docs.nestjs.com/http/cookies) and [Session](https://docs.nestjs.com/http/session). `express-session` runs unchanged, including with `connect-redis`.

There are two ways to set a cookie, and they use different units. `response.cookie()` takes `maxAge` in milliseconds, as in Express, while the HTTP adapter's `setCookie()` takes seconds.

The options of `response.cookie()` are `BunCookieOptions`, with the same names as in Express: `maxAge`, `expires`, `path`, `domain`, `httpOnly`, `secure`, `sameSite`, `signed`, `priority`, `partitioned` and `encode`. Only `path` has a default, `'/'`. `signed: true` needs the `cookie-parser` middleware with a secret, and throws without it.

You don't need a package for `@Cookies()`. For `request.cookies` and `request.session`, [declare the fields](#adding-a-field). Call `request.session.regenerate()` at every login, so that nobody gets logged in with a session ID that an attacker has planted.

### Secure cookies behind a proxy

A session cookie with `secure: true` needs HTTPS. Behind a proxy that terminates HTTPS, the application only sees plain HTTP, unless you name the proxy in [`trustProxy`](/http/proxies/).

:::danger[Warning]
Without `trustProxy`, the login succeeds, but `express-session` does not set a cookie. You get no error.
:::
