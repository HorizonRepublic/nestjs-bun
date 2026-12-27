---
title: Body parsing
searchTitle: "Body parsing in NestJS on Bun: JSON, raw, forms"
description: How to accept larger bodies, other formats and nested forms with BunAdapter, and how to turn the body parser off.
---

`BunAdapter` parses JSON and forms of up to 100 KB before your handler runs, and `@Body()` gives you the result. Forms and query strings are parsed flat, without nested objects.

## Larger bodies

A body above 100 KB gets a `413`. To accept more, raise the parser's `limit` before the application starts:

```ts file="http/body-parsing/main.ts" region="limit"

```

Each parser has its own limit, so forms stay at 100 KB here. The limit counts bytes after decompression. Do not set `limit: Infinity` for clients you don't trust, because a single request could then fill the memory.

## Other formats

A body with a type that no parser handles is not read: `@Body()` gives you `undefined`, and the request is a stream of up to 128 MB. Two more parsers are built in, and you only have to turn them on. `'text'` gives you a string, `'raw'` a `Buffer`:

```ts file="http/body-parsing/main.ts" region="types"

```

Unless you set a `type`, they handle `text/plain` and `application/octet-stream`. The [reference](/reference/platform/) lists every parser's options. For `multipart/form-data`, see [File upload](/http/file-upload/).

To check the signature of a [webhook](https://docs.nestjs.com/http/webhooks), you need the bytes exactly as they were sent. Set `rawBody` in the third argument, after the adapter:

```ts file="http/body-parsing/main.ts" region="raw"

```

You'll find them in `request.rawBody`, as described in [Raw body](https://docs.nestjs.com/faq/raw-body). It's missing if no parser has read the body.

## Turning the parser off

To turn body parsing off everywhere, set `bodyParser: false` in the third argument of `NestFactory.create()`. `@Body()` is then `undefined`, and your handlers read the request as a stream. You can turn a single parser back on with `app.useBodyParser('json')`.

To skip a single route, for example one that forwards requests to another server, give the parser a function as its `type`:

```ts file="http/body-parsing/unread-route.ts" region="type" title="main.ts" {2-3}

```

## Nested forms

A form field named `owner[name]` keeps the brackets in its key. For nested objects, install `qs` and `@types/qs`, import it with `import * as qs from 'qs'`, and pass it as the `parser` for forms:

```ts file="http/body-parsing/main.ts" region="forms"

```

The application fails to start with Express's `{ extended: true }` option.

Without `arrayLimit`, `qs` turns a list of more than 20 items into an object. `1000` matches the default `parameterLimit`. The adapter checks `limit` and `parameterLimit` before it calls your function, but nesting depth and keys such as `__proto__` are up to the function. `qs` takes care of both.

## Query strings

`?owner[name]=Ann` gives you `{ 'owner[name]': 'Ann' }`, as in Express without `app.set('query parser', 'extended')`. If your application has that line, pass a parser to the adapter:

```ts file="http/query-strings/main.ts" {9-11}

```

A query that the parser rejects, as `qs` can with `strictDepth`, gets a `400`.

A repeated key gives you an array: with `?name=Tom&name=Mia`, `@Query('name')` is an array even if its type says `string`. Validate every query before it reaches a database. With nested queries, `?name[$ne]=Tom` becomes `{ name: { $ne: 'Tom' } }`, which MongoDB reads as a condition.

## Rejected bodies

A body that can't be read never reaches your handler. The error goes through your exception filters, and the client gets one of these responses:

| Status | Message                                        | Cause                                                       |
| ------ | ---------------------------------------------- | ----------------------------------------------------------- |
| `400`  | `The body is not valid JSON`                   | A syntax error                                              |
| `400`  | `The JSON body must be an object or an array`  | A single string or number. `strict: false` allows it        |
| `400`  | `Object contains forbidden prototype property` | A `__proto__` key, or `prototype` inside `constructor`      |
| `400`  | `The JSON is nested too deep`                  | More than 5000 levels                                       |
| `413`  | `request entity too large`                     | The body is above the `limit`                               |
| `413`  | `too many parameters`                          | A form with more than 1000 fields. Raise `parameterLimit`   |
| `415`  | `unsupported charset "..."`                    | A charset the parser can't read                             |
| `415`  | `content encoding unsupported`                 | A compression other than `gzip`, `deflate`, `br` and `zstd` |

An empty JSON body is not an error and gives you `{}`.

Compressed bodies are decompressed for you. To reject them with a `415` instead, set `{ inflate: false }`.

Changing `Content-Type` in middleware has no effect on which parser runs, because parsers look at the headers as they were sent. Set the parser's `type` instead.
