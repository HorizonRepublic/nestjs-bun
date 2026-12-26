# What comes from Bun

Some limits of these packages are those of Bun itself, seen on Bun 1.5.0. Where we can, we work around them. We look at this list with each new version of Bun, and take a line out once it is no longer true.

## Expected to change

| What Bun does                                                                                                                              | What it means for you                                                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sends a stream that is not over at once in chunks, without its `Content-Length` ([bun#10507](https://github.com/oven-sh/bun/issues/10507)) | A browser shows no progress for a download from S3 or an archive made on the fly. A file on the disk keeps its length on a route without `compression`: use `sendFile()`, or a `StreamableFile` of `createReadStream()`, see [Files](files.md) |
| Does not tell when the last byte of an answer is out                                                                                       | `app.close()` waits longer after a large answer, see [Limits and timeouts](limits.md)                                                                                                                                                          |
| Keeps the time limit of a body over HTTPS until the answer, when no parser and no stream reads the body                                    | A handler that leaves a body unread and works longer than `bodyTimeout` is cut, also one that reads by `request.webRequest`: raise the limit there                                                                                             |
| Loses the end of a large answer now and then, for a client that sends `Connection: close` and reads for more than a minute                 | Let slow clients keep the connection, which is the default of HTTP/1.1                                                                                                                                                                         |
| Tells of a WebSocket client only what the system has taken, on Linux in steps of about 1.5 MB                                              | A slow client may look as if it had stopped reading: raise `stalledTimeout`, and `pingTimeout` for Socket.IO, see [WebSockets](websockets.md) and [Socket.IO](socket-io.md)                                                                    |
| Does not tell on Linux that a client has left which is not read from while messages wait for it                                            | `handleDisconnect()` comes only once `stalledTimeout` or `idleTimeout` is over                                                                                                                                                                 |

## By design

| What Bun does                                                                  | What it means for you                                                                              |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Refuses a body above 128 MB itself, unless a parser or a gateway asks for more | Exception filters do not see that 413                                                              |
| Looks at the time every few seconds                                            | A connection may live a little longer than its limit                                               |
| Sends no status from 600 on, and the standard text of others                   | See [Differences from Node](node-differences.md)                                                   |
| Has one limit for messages and one for compression per port                    | Declare the gateway that needs most first, before the server starts, see [Socket.IO](socket-io.md) |
