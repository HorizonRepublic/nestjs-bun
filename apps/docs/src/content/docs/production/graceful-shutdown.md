---
title: Graceful shutdown
searchTitle: Graceful shutdown of NestJS on Bun
description: How to stop a NestJS application on Bun without losing requests, in a container, during a rolling restart and with open streams.
---

Every deployment stops the old version of your application while it's still answering requests. Turn on the shutdown hooks so that those requests can finish first:

```ts file="production/graceful-shutdown/main.ts" {9}

```

On `SIGTERM`, `BunAdapter` stops accepting new connections and waits for the requests in progress. Then the process exits with code 0.

:::danger[Warning]
Copy the whole line, including `useProcessExit`. The first process in a container does not exit on a signal alone, and a timer or an open connection also keeps it alive. Docker then kills it after 10 seconds, along with every request it was handling.
:::

Close databases in `onApplicationShutdown()`, which runs after the last answer. `onModuleDestroy()` and `beforeApplicationShutdown()` run before it, and requests that still need the database would fail if you closed it there.

## Time for running requests

Requests in progress have 10 seconds to finish. After that they're dropped, and the number of dropped requests is logged. For long downloads or reports, raise `shutdownTimeout`, for example `new BunAdapter({ shutdownTimeout: 60_000 })`. With `Infinity`, the application waits for all of them.

Your platform has to wait longer than that:

| Platform       | Waits by default | Where to change it              |
| -------------- | ---------------- | ------------------------------- |
| Docker         | 10 s             | `docker stop -t 30`             |
| Docker Compose | 10 s             | `stop_grace_period`             |
| Kubernetes     | 30 s             | `terminationGracePeriodSeconds` |

Once your application has sent an answer above 64 KB, a connection that never sent a request also delays the shutdown, up to `shutdownTimeout`, because Bun doesn't report when the last byte is out. Connections waiting for their next request do not.

## Rolling restarts

A request can still get lost if it arrives just as the application closes its connection. To lose none, the application has to keep answering until the proxy has stopped sending it requests. You need three things:

1. A delay in [Terminus](https://docs.nestjs.com/reliability/terminus): `TerminusModule.forRoot({ gracefulShutdownTimeoutMs: 5000 })`. During this time the health check fails, while all other routes keep answering.
2. A proxy that runs the health check more often than that. Caddy does it every 30 seconds by default. Set `health_interval` to change that:

```text file="production/graceful-shutdown/Caddyfile" title="Caddyfile" {3-4}

```

3. An `idleTimeout` longer than the proxy keeps its connections, here `new BunAdapter({ idleTimeout: 75_000 })`. [Proxies](/http/proxies/) has the details.

Restart one instance at a time, and wait until the new one is healthy. Kubernetes removes a stopping pod from its Service by itself, so there the delay is enough. The free version of nginx has no health check of its own, and the delay alone does not help there. Your platform has to wait long enough for the delay and `shutdownTimeout` together.

To refuse new requests at once instead, set [`return503OnClosing`](https://docs.nestjs.com/faq/keep-alive-connections).

## Ending streams

A stream of server-sent events never ends on its own and delays the shutdown by the whole `shutdownTimeout`. End it when the application closes:

```ts file="production/graceful-shutdown/events.controller.ts" {9,15,20}

```

`ReplaySubject` keeps the signal for streams that are opened after it was sent. With a plain `Subject`, such a stream would stay open until the timeout.

## Closing gateways

By default, `BunWsAdapter` closes its clients with code 1001 right away. It does not wait for handlers that are still running, or for messages that a slow client hasn't read. `new BunWsAdapter(app, { gracefulShutdown: true })` gives both of them 10 seconds, which you can change with `gracePeriod`. Your own `client.close()` calls during the shutdown then wait too, except in `onModuleDestroy()` and `beforeApplicationShutdown()`, which run too early for that.

`BunIoAdapter` needs no option. It waits until its clients have read what was sent to them, up to `shutdownTimeout` and 30 seconds at most.
