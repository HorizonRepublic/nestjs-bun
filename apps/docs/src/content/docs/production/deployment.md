---
title: Deployment
searchTitle: Deploy NestJS on Bun with Docker
description: Dockerfiles for NestJS on Bun, including one for a monorepo, plus health checks, a cluster, executables and serverless functions.
---

There's no build step when you deploy, because Bun runs TypeScript directly. This `Dockerfile` copies the sources and starts them:

```dockerfile file="production/deployment/Dockerfile"

```

- `tsconfig.json` has to be in the image, because Bun reads the decorator options from it at startup.
- Folders that your application reads, such as `public` or `views`, need their own `COPY` line.
- `bun.lock` comes from `bun install`, which can also read npm's `package-lock.json`.
- This image is based on Debian. Native addons such as `bcrypt`, `argon2` and `sharp` work in it, and in `oven/bun:1.5.0-alpine` too. Do not copy `node_modules` from your machine, where they're built for another system.
- With `COPY . .`, list `.env*` and `node_modules` in `.dockerignore`. Anyone who can pull the image can read its files.

Turn on [Graceful shutdown](/production/graceful-shutdown/), or you'll lose requests with each new version. For an application behind a proxy, see [Proxies](/http/proxies/).

## One application in a monorepo

With Bun workspaces, the lock file is in the root. Copy it together with the `package.json` of the application and of each workspace it needs, here `libs/names`. You can leave out the other applications. `tsconfig.base.json` stands for the file that your `tsconfig.json` extends:

```dockerfile file="production/deployment/monorepo.Dockerfile" title="apps/cats/Dockerfile" {4-7,16}

```

Build it from the root: `docker build -f apps/cats/Dockerfile .`. Keep the last `WORKDIR`: Bun reads the `tsconfig.json` in the folder where it starts, and without that line the application fails to start with an error about `descriptor.value`.

## Writable folders

The `bun` user can't write to `/app`. Create folders for uploads and the like before the `USER bun` line:

```dockerfile title="Dockerfile"
RUN mkdir uploads && chown bun:bun uploads
```

## Health check

The image has neither `curl` nor `wget`, but Bun can request a route such as `/health` itself. Add this before `CMD`:

```dockerfile file="production/deployment/healthcheck.Dockerfile" title="Dockerfile"

```

Kubernetes ignores `HEALTHCHECK` and sends its own requests. To check a database as well, use [Terminus](https://docs.nestjs.com/reliability/terminus).

## Several processes

One process runs your JavaScript on one core. To use more cores, start more containers. On Linux, several processes can also share a port, like a Node.js cluster. Listen with `app.listen({ port: 3000, reusePort: true })`, save this file as `src/cluster.ts`, and start it instead of `src/main.ts`:

```ts file="production/deployment/cluster.ts" {4,13,18}

```

It passes `SIGTERM` on to the processes and waits for them. Otherwise Docker would kill them all after 10 seconds, along with their requests. On macOS, one process gets all the connections.

Each process has its own memory. Move sessions, rate limiter counters, and gateway rooms and topics to Redis or a database first. Scheduled jobs run in every process, so give them a lock or a separate process.

## One file

Bun can pack your application, its packages and Bun itself into one executable. The machine you run it on then needs neither Bun nor `node_modules`:

```sh file="production/executables/build.sh"

```

`--external` leaves out packages that NestJS only loads when they're used. If you leave out one that is used, the build succeeds but the application fails to start. In two cases you need different lines:

| Your application uses | Change                                                                                                                           |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `BunWsAdapter`        | `@nestjs/platform-socket.io` instead of `@nestjs/websockets`                                                                     |
| Terminus              | Add whichever of `@nestjs/axios`, `@nestjs/typeorm`, `@nestjs/mongoose`, `@nestjs/sequelize` and `@mikro-orm/core` you don't use |

- An executable only runs on the kind of system it was built for. One built on Debian won't start on Alpine.
- `--asset=public` packs a folder too. Refer to it as `join(import.meta.dirname, 'public')`, and `useStaticAssets()` and `sendFile()` will serve it from the executable. With `--aot`, the folder keeps its place on disk instead: for `src/main.ts` with `public` next to `src`, write `join(import.meta.dirname, '../public')`. Folders you don't pack stay next to the executable, and their paths are relative to the folder you start it from.
- With `--minify`, add `--keep-names`, or your logs will show short names instead of your class names.
- `bun build --target=bun`, with the same `--external` lines, gives you a single JavaScript file that you start with Bun.

## Serverless

A serverless platform or a `node:http` server can call your application, which then doesn't open a port. Call `await app.init()` instead of `listen()`, and pass the function that `app.getHttpAdapter().getInstance()` returns to `serverless-http` or `createServer()`, as in the [Serverless](https://docs.nestjs.com/faq/serverless) chapter. It still has to run on Bun:

- **AWS Lambda** needs a container image. Lambda has no client for Bun, so the image's start command has to fetch the events from the [Runtime API](https://docs.aws.amazon.com/lambda/latest/dg/runtimes-api.html) and send the answers back.
- **Vercel** supports [Bun 1.4](https://vercel.com/docs/functions/runtimes/bun) at most, as of December 2026. These packages need 1.5.
- **Cloudflare Workers** do not run Bun. [Cloudflare Containers](https://developers.cloudflare.com/containers/) take an image, built for `linux/amd64`.

In this setup, the other server owns the connections. Gateways do not run, answers have no `Content-Length`, and `httpsOptions`, `idleTimeout` and `bodyTimeout` have no effect. To shut down, close the other server first, then call `app.close()`.
