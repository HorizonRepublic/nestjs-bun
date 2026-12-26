# Limits and timeouts

What the adapter refuses with its default options. All of it can be changed, except what the last column says is fixed.

| What                                                 | Default                                       | Where to change it                                    |
| ---------------------------------------------------- | --------------------------------------------- | ----------------------------------------------------- |
| JSON or form body                                    | 100 KB, counted after decompression; then 413 | `app.useBodyParser(type, { limit })`                  |
| Body a handler reads by itself                       | 128 MB; then 413                              | a higher `limit` of a body parser raises it           |
| Levels of JSON, also in messages of gateways         | 5000; then 400, for gateways see below        | fixed                                                 |
| Fields of a form                                     | 1000; then 413                                | `app.useBodyParser('urlencoded', { parameterLimit })` |
| Time for a parsed body, or for each part of a stream | 60 s                                          | `bodyTimeout`                                         |
| Silent connection, or headers that do not end        | 10 s                                          | `idleTimeout`                                         |
| Route parameter                                      | 100 characters; then 414                      | `maxParamLength`                                      |
| Segments of a path                                   | 32; then 404                                  | `maxPathSegments`                                     |
| Requests and Socket.IO clients after `app.close()`   | 10 s                                          | `shutdownTimeout`                                     |
| Request line and headers                             | about 16 KB, or about 200 headers; then 431   | fixed by Bun                                          |

The limits of Node's server work by their names, on `app.getHttpServer()`:

| Name                                     | Here                                                                                                                   |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `keepAliveTimeout`                       | `idleTimeout`: 0 for no limit, up to 255 seconds; more throws                                                          |
| `requestTimeout`                         | `bodyTimeout`: the same range                                                                                          |
| `headersTimeout`                         | not kept: headers count within `idleTimeout`, and a shorter limit logs a warning                                       |
| `setTimeout()`, `timeout`                | `response.setTimeout()` for each request; files, large answers sent whole and silent connections have the limits above |
| `maxConnections`, `maxRequestsPerSocket` | throw: set them in the proxy                                                                                           |

`setTimeout()` counts behind a server of `node:http` too. Its callback answers with the response: text written to the socket is lost, as `socket.write()` and `socket.end()` only cut the answer under way. On Linux Bun tells of what a client has taken every megabyte or two, so give slow clients time for 3 MB.

JSON of more than 5000 levels is refused, as Bun needs seconds to write it again, which many handlers and exception filters do, and no other client is answered meanwhile. A WebSocket gateway ignores such a message, as it does one that is no JSON, unless a `messageParser` of your own reads it, which then has to look at the levels itself; Socket.IO closes the connection of the client, with all its namespaces.

Read a body to its end before you reply: Bun drops what is left of it with the answer. The stream then fails with a `RequestAbortedError`, where Node would go on.

For a parsed body `bodyTimeout` counts until the parser has read its end. When middleware listens to the body and pauses the request, that time counts too, but only until the client has sent everything: one that never goes on keeps the request open, as on Node. Over HTTPS the time may go on, and cut it.

The answer to a refused body goes out at once, but for a client that sends `Connection: close`: it gets it once it has sent the rest, or after 10 seconds if it still sends or has stopped in the middle. With a `bodyTimeout` below that, one that has stopped is cut without an answer. A client of HTTP/1.0, or one that sends more than 100 MB or for longer, may miss the answer when it reads only after it has sent everything.

The 413 for more than 128 MB comes from Bun: exception filters do not see it. It counts for uploads through multer too.

`bodyTimeout` also counts while your code has not begun to read: a body of more than about 1 MB waits at the client then. Start to read an upload in time, or raise the limit when a guard or middleware before it is slow. Over HTTPS a body that no parser and no stream reads may count until the answer, also when all of it has come: raise the limit when a handler leaves a body unread, or reads it by `request.webRequest`, and works longer than that.

A client has `idleTimeout` to take an answer, too, and at least two minutes for a file or an answer above 64 KB. What waits in the buffers of the system counts as well, so a client that needs longer for the last megabytes is cut although it reads: raise `idleTimeout` for clients that slow.

An application that has sent a file or a streamed answer above 64 KB, or over HTTPS any answer above it, waits longer in `app.close()`: until all connections are done, up to `shutdownTimeout`, also for a browser that has connected but asked for nothing. Bun does not tell when the last byte is out, and would cut it. With `shutdownTimeout: Infinity` and `idleTimeout: 0` that wait ends two minutes after the last answer.

Bun looks at the time every few seconds, so a connection may live a little longer. Behind a load balancer, set `idleTimeout` higher than the idle timeout there.

A path may have one empty segment inside or at its end, as in `/proxy/https://example.com`, up to 16 segments; a wildcard at the end of a route then gets an empty item for it, while one before the end, as in `img/*url/raw`, does not match. A path that begins with `//`, or has more of them, is a 404.

Requests that two servers could read in two ways are refused: two `Host` headers, a length together with chunks, two different lengths. Other headers that are sent twice are joined with a comma, while Node takes the first of some. A joined `Authorization` is no valid Basic or Bearer credential; let a proxy refuse those requests if it reads the header too.
