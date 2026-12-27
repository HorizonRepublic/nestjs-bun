---
title: Observability
searchTitle: Sentry, OpenTelemetry and logs for NestJS on Bun
description: What to set up so that Sentry, OpenTelemetry and Datadog see the requests of a NestJS application on Bun.
---

Nest's logger, `nestjs-pino` and `nest-winston` work on Bun as they are. Tools that watch the HTTP server need one more step.

`nestjs-pino` logs all the headers of a request, including tokens and session cookies. Set `redact` in its options to `['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]']`, and add any other headers that contain secrets.

## Sentry

Install `@sentry/nestjs` and `@sentry/bun`, and follow Sentry's [NestJS guide](https://docs.sentry.io/platforms/javascript/guides/nestjs/). Then start the application with a preload:

```sh
bun --preload @sentry/bun/import src/main.ts
```

Without the preload, errors still arrive, but every trace is named `GET` and shows no controllers. Do not add `init()` from `@sentry/bun` or `bunServerIntegration()`, or each request is traced twice.

`--preload` has no effect in a bundle or an executable. For those, build with `Bun.build()` and add `sentryBunPlugin()` from `@sentry/bun/plugin` to its `plugins`.

When the application stops, the traces of the last requests are lost, because Sentry only sends them every few seconds. To keep them, add this provider and turn on the [shutdown hooks](/production/graceful-shutdown/):

```ts file="production/observability/flush-traces.ts" {9}

```

In a gateway, Sentry doesn't isolate messages from each other. Call `Sentry.setUser()` inside `Sentry.withIsolationScope()`.

## OpenTelemetry

The HTTP instrumentation watches Node.js's server and sees no requests on Bun. Open the span in a middleware instead:

```ts file="production/observability/trace-request.ts"

```

Add it with `app.use(traceRequest)` before all other middleware. The span joins the caller's trace and is named after the route, as in `GET /cats/:name`. To keep the last spans, call `await sdk.shutdown()` in `onApplicationShutdown()`.

## Datadog

`dd-trace` sees the requests, but names them by a pattern such as `GET /:p1/:p2`. To name them by route, use an interceptor that sets the active span's `resource.name` tag from `request.method` and `request.route.path`.
