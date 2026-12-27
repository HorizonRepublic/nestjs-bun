# Sending files

| From a handler                               | Use it for                                                  |
| -------------------------------------------- | ----------------------------------------------------------- |
| `return new StreamableFile(stream)`          | anything a stream or a buffer gives; interceptors still run |
| `response.sendFile(path, options, callback)` | a file on the disk, with caching, 304 and ranges            |
| `response.send(stream)`                      | a stream of Node.js or the web, or a `Blob`, with `@Res()`  |

A `StreamableFile` of `createReadStream()` answers a `Range` header by itself, with a 206 or a 416; on Node it is always sent whole. One that covers only a part of its file is not split further. A stream that you have changed, with a method of its own or a listener of "data", "readable" or "end", is sent whole here too, without a length. One of "close" changes nothing. It may delete the file, but must not write to it: a client may still be downloading. A stream over a descriptor that you have opened has its length only on Linux, and with a `start`. Begin to read it yourself in the same turn as you send it: later Bun has the file, and the stream gives you nothing.

Bun reads a file itself, so it goes out with its length and without passing through JavaScript, unless middleware such as `compression` has replaced `write()` to see every part. Middleware that has replaced only `end()`, such as `express-session`, still holds the file until it is done: with a session store that hangs, no byte goes out. With `write()` replaced, a file has no `Content-Length`, also when nothing gets compressed, and a `StreamableFile` answers no ranges, while `sendFile()` still does. Leave the routes with files out of such middleware: `consumer.apply(compression()).exclude('files/*path').forRoutes('*path')`. It has a `Content-Disposition: inline` unless you set another: without one Bun would tell the name of the file.

## `response.sendFile()`

```ts
@Get('manuals/:name')
read(@Param('name') name: string, @Res() response: BunHttpResponse) {
  response.sendFile(name, { root: '/srv/manuals', maxAge: '1d' });
}
```

It works as in Express: the type comes from the extension, `ETag` and `Last-Modified` from the file, and conditional requests and single ranges are answered.

- **Give a `root` when the path comes from a request.** Nothing leads out of it: `..` is a 403. Symbolic links are followed, so nobody else should be able to create them there.
- **Names that start with a dot are a 404**, for folders of the path too; `dotfiles` allows them or answers 403.
- **A missing file goes to your exception filters** as a 404 that does not tell the path. With a callback, answering is up to you: `(error) => { ... }`, where `error.code` is `ENOENT`.
- **Without an error the callback runs once the file is handed to Bun**, and may delete it. Do not write new content to the same path there: a client that still downloads gets a mix of both, so give each export a name of its own. Bun does not tell when the last byte is out, nor that it could not open the file after all, such as for an ACL or without a free descriptor: the client then gets a bare 500, and the log has the error.

| Option                 | Default        |                                                        |
| ---------------------- | -------------- | ------------------------------------------------------ |
| `root`                 | none           | folder of a relative path                              |
| `dotfiles`             | `'ignore'`     | or `'allow'`, `'deny'`                                 |
| `maxAge`, `immutable`  | `0`, `false`   | `Cache-Control`; milliseconds or a text such as `'1d'` |
| `cacheControl`         | `true`         | `false` sends no `Cache-Control`                       |
| `etag`, `lastModified` | `true`         |                                                        |
| `acceptRanges`         | `true`         |                                                        |
| `headers`              | none           | set only when the file is sent                         |
| `index`                | `'index.html'` | for a path that ends with a slash; `false` for none    |
| `extensions`           | none           | tried when a file is missing: `['html']`               |
| `start`, `end`         | the whole file | first and last byte; ranges count within them          |

## Coming from Express

- An unknown option throws, as a mistyped `root` would open more than you meant.
- An error answer carries neither the `ETag` nor the `Cache-Control` of the file.
- Conditions and ranges count for `GET` and `HEAD` only.
- A range for more of the end than there is, as `bytes=-500` of a shorter file, gets all of it with a 206, where Express gives a 416.
- Several ranges at once get the whole file, unless they touch, as in Express.
- A whole file sent instead of a range, as its `If-Range` is old or `acceptRanges` is off, may come without a length.
- `response.send(stream)` sends the stream, where Express would send its fields as JSON. It takes the type of a `Blob`, but Bun sends all but small ones without a length; `sendFile()` keeps it and is faster for a file on the disk.
- `response.send()` refuses a `Response`: set its status and headers, then send its `body`.
