---
title: Sending files
searchTitle: Send and stream files in NestJS on Bun
description: How to send files from disk, private files and downloads, serve public folders, and use compression in NestJS on Bun.
---

`response.sendFile()` sends a file from disk, along with its type, length and cache headers:

```ts file="http/sending-files/photos.controller.ts" {13}

```

A missing file or a folder gets a `404`, and so does any path with a file or folder name that starts with a dot. A path that leads outside `root` gets a `403`.

:::danger[Warning]
Always set `root` if any part of the path comes from a request. Without it, `sendFile()` accepts any absolute path. Symbolic links inside `root` are followed. Make sure nobody else can create them there.
:::

[`StreamableFile`](https://docs.nestjs.com/http/file-upload#streaming-files) works as well, and a missing file gets a `400`. When you build one from `createReadStream()`, the response has a length and supports range requests, which it doesn't on Node.js. With `start` or `end`, only the length remains, and you lose both if you listen to the stream's data or change the stream. Any [other stream](/production/limits-and-timeouts/#what-bun-cannot-do) is sent without a length.

## Private files

Guards protect a route that uses `sendFile()` like any other route. Give each user their own folder, named by an ID that your application generated, and take that ID from the guard. If users could choose the name, `.` would open everyone's folders:

```ts file="http/sending-files/documents.controller.ts" region="documents" title="documents.controller.ts" {2,11-12}

```

`SignedInGuard` stands for your own guard, which sets `request.user`, and `documents` is the path of the folder that contains the user folders. The example sets its own `Cache-Control` because the default one says `Cache-Control: public`, and a CDN could then keep the file for others.

## Downloads

To make the browser save a file instead of showing it, set `Content-Disposition`. Let the `content-disposition` package encode the name, because a header can only contain ASCII letters:

```ts file="http/sending-files/downloads.controller.ts" {5,17}

```

Send files uploaded by users this way too, and add `X-Content-Type-Options: nosniff`. The scripts in an HTML or SVG file that opens in the browser run as if they were part of your application.

## Removing a file after sending

Pass a function as the last argument of `sendFile()`. It's called when it's safe to remove the file:

```ts file="http/sending-files/exports.controller.ts" region="export" title="exports.controller.ts" {3,7-11}

```

Errors then go to this function and no longer reach your exception filters. Respond to them here. Give each export its own name, because a client may still be downloading when the function runs.

## A folder

`app.useStaticAssets()` serves a folder of public files without a controller:

```ts file="http/static-files/main.ts" {11}

```

Set a `prefix`, because without one, every GET request to your API checks the disk first. A folder that doesn't exist causes a warning at startup and a `404` for its files. Symbolic links are followed, even if they lead outside the folder.

For a single-page application, use `@nestjs/serve-static`, as described in [Serve static](https://docs.nestjs.com/recipes/serve-static).

:::danger[Warning]
Guards do not run for static files. To protect a folder, add middleware with `app.use('/members', ...)` before `useStaticAssets()`. Keep private folders out of public ones: macOS and Windows ignore case, so `/assets/MEMBERS/` would get past a check for `/assets/members`.
:::

Protect whole folders rather than single files, because `/docs/` also shows `/docs/index.html`.

## Compression

Compress at your proxy if you have one, because compression takes CPU time away from your handlers. Otherwise use the `compression` package, as in Nest's [Compression](https://docs.nestjs.com/http/compression) chapter.

Exclude routes that send files or streams. Middleware that replaces the response's `write()`, as `compression` does, removes `Content-Length` from files, which leaves browsers unable to show progress. A `StreamableFile` also loses range support, and small chunks of a stream are held back:

```ts file="http/compression/without-files.module.ts" region="module" title="app.module.ts" {4}

```

Session and access log middleware, such as `express-session` and `morgan`, leaves files alone, except that a file is not sent until the session is saved.

## Options

`sendFile()` and `useStaticAssets()` share most of their options. An unknown option throws an error.

| Option                 | Default        | For          | What it does                                                                                                                        |
| ---------------------- | -------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| `root`                 | none           | `sendFile()` | The folder that relative paths start from                                                                                           |
| `headers`              | none           | `sendFile()` | Only set when the file is sent, not on errors                                                                                       |
| `prefix`               | `'/'`          | a folder     | The path under which the files are served                                                                                           |
| `redirect`             | `true`         | a folder     | Redirects `/docs` to `/docs/` if it's a folder                                                                                      |
| `fallthrough`          | `true`         | a folder     | With `false`, a missing file is answered at once, without trying your routes                                                        |
| `setHeaders`           | none           | a folder     | A function `(response, path, stats)` that adds headers                                                                              |
| `maxAge`               | `0`            | both         | How long browsers keep the file, in milliseconds or as a string such as `'1d'`                                                      |
| `immutable`            | `false`        | both         | Tells browsers not to check for changes until `maxAge` is over                                                                      |
| `cacheControl`         | `true`         | both         | `false` leaves out `Cache-Control`                                                                                                  |
| `etag`, `lastModified` | `true`         | both         | The headers browsers use to check for changes                                                                                       |
| `acceptRanges`         | `true`         | both         | Whether clients may request part of the file                                                                                        |
| `dotfiles`             | `'ignore'`     | both         | `'allow'` also sends files and folders whose names start with a dot, such as `.git/config`. `'deny'` answers `403` instead of `404` |
| `index`                | `'index.html'` | both         | The file to send for a path that ends with a slash, or `false`                                                                      |
| `extensions`           | none           | both         | Tried if a file is missing: `['html']` finds `about.html` for `/about`                                                              |
| `start`, `end`         | the whole file | both         | The first and last byte to send                                                                                                     |

For a folder, `'deny'` only has this effect together with `fallthrough: false`.
