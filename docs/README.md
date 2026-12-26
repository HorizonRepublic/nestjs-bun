# Documentation

## Guides

| Guide                                        | About                                                                  |
| -------------------------------------------- | ---------------------------------------------------------------------- |
| [Getting started](guides/getting-started.md) | A new application, from an empty folder to an answer                   |
| [Moving an application](guides/migration.md) | From Express, Fastify or Node to Bun, step by step                     |
| [Deployment](guides/deployment.md)           | Containers, stopping without lost requests, proxies, several processes |
| [Performance](guides/performance.md)         | What makes an application fast, and how to measure it                  |

## Notes

Each note states what you have to know about one subject, and why.

| Note                                                 | About                                                                                       |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| [Query strings](notes/query-strings.md)              | Why `a[b]=c` is not nested by default, and how to plug in `qs`                              |
| [Forms](notes/forms.md)                              | Why `user[name]=John` is not nested by default, and how to plug in `qs`                     |
| [Compressed bodies](notes/compressed-bodies.md)      | Which formats a request may use, and what the limit counts                                  |
| [AOT and JIT](notes/aot-and-jit.md)                  | Why the JIT is the recommended mode, when AOT is worth it, and how to read our benchmarks   |
| [Limits and timeouts](notes/limits.md)               | What is refused by default, and where to change it                                          |
| [Differences from Node](notes/node-differences.md)   | What an application that moves from `NodeAdapter` may notice                                |
| [What comes from Bun](notes/bun.md)                  | Which limits are those of Bun, and what to do about them                                    |
| [Listening](notes/listening.md)                      | Ports, Unix sockets and several processes on one port                                       |
| [HTTPS](notes/https.md)                              | Which TLS options work, and what happens to requests while an application closes            |
| [Proxies](notes/proxies.md)                          | Which client address, host and protocol an application sees behind a proxy                  |
| [Files](notes/files.md)                              | What sending a file supports, and where it differs from Express                             |
| [WebSockets](notes/websockets.md)                    | Which pages may connect to a gateway, and how to allow more                                 |
| [Socket.IO](notes/socket-io.md)                      | What the Socket.IO adapter supports, and which options it refuses                           |
| [Order of middleware](notes/middleware-order.md)     | Which routes middleware runs for, and how to protect the documentation of Swagger           |
| [Static files](notes/static-files.md)                | How to serve a folder, and how to protect a part of it                                      |
| [Views](notes/views.md)                              | Which template engines work, and what a view gets                                           |
| [Packages of the ecosystem](notes/ecosystem.md)      | Which packages work, which need a step, and what to take instead                            |
| [Integrations](notes/integrations.md)                | What GraphQL, Sentry and tools that watch the server need                                   |
| [Errors to catch](notes/errors.md)                   | Which errors the packages export                                                            |
| [Data of the current request](notes/request-data.md) | Why to prefer `AsyncLocalStorage` to request-scoped providers, and how to set up nestjs-cls |
| [Testing](notes/testing.md)                          | How to answer requests without a server, and what `app.inject()` leaves out                 |
