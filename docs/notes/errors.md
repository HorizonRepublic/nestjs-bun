# Errors to catch

The packages export the errors that an application can meet at run time:

| Error                      | Package                             | When                                                                                 |
| -------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------ |
| `SendFileError`            | `platform`                          | A file cannot be sent; reaches the callback of `sendFile()` or the exception filters |
| `ResponseAlreadySentError` | `platform`                          | Code answers twice, or changes headers after the answer                              |
| `ViewError`                | `platform`                          | A view of `@Render()` cannot be rendered                                             |
| `SocketClosedError`        | `platform-ws`                       | The callback of `client.send()`, once the client has gone                            |
| `GatewayPortError`         | `platform-ws`, `platform-socket.io` | The own port of a gateway is taken                                                   |

Errors of wrong settings, such as an unknown option, are not exported. They stop the start and name what to change, so there is nothing to catch.
