# Errors to catch

The packages export the errors that data or bad luck can cause at run time:

| Error                      | Package                             | When                                                                                                 |
| -------------------------- | ----------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `SendFileError`            | `platform`                          | A file cannot be sent; see below                                                                     |
| `InvalidHeaderValueError`  | `platform`                          | A header value HTTP does not allow, such as a file name in Cyrillic or a line break                  |
| `InvalidCookieError`       | `platform`                          | A name, value or attribute that would break the cookie                                               |
| `ResponseAlreadySentError` | `platform`                          | A second answer, or a header after the answer; `write()` gives it to its callback                    |
| `ViewError`                | `platform`                          | No view engine, or no such view; an error inside a template comes as the engine throws it, see below |
| `SocketClosedError`        | `platform-ws`                       | The callback of `client.send()`, once the client has gone                                            |
| `GatewayPortError`         | `platform-ws`, `platform-socket.io` | The own port of a gateway is taken; `app.listen()` rejects. Its `port` tells which one.              |

The callback of `sendFile()` gets a `SendFileError` with a `statusCode`. Without a callback, exception filters get an `HttpException` when the status is a 4xx, such as for a missing file, so `@Catch(SendFileError)` sees only files that cannot be read.

An error inside a template that Nest would answer with its message, as one of `http-errors` or any with a `statusCode` and a `code`, becomes a `ViewError` with a 500: the message could show the source of the view. The error itself is the `cause`.

Other errors tell of a mistake in the code and are not exported. Wrong options of the adapters stop the start; wrong calls in a handler, such as `status(99)`, reach the exception filters.
