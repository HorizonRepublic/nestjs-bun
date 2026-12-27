# Deployment

## Container

```dockerfile
FROM oven/bun:1.5
WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

COPY tsconfig.json ./
COPY src ./src

USER bun
ENV NODE_ENV=production
EXPOSE 3000
CMD ["bun", "src/main.ts"]
```

- **Start `bun` itself, not `bun run start`**: one process less, and the container ends with the exit code of the application.
- **The user `bun` may not write to `/app`.** Give it the folders it needs before `USER bun`: `RUN mkdir uploads && chown bun:bun uploads`. Copy others that the application reads, such as `public`.
- A health check without other tools: `HEALTHCHECK CMD ["bun", "-e", "process.exit((await fetch('http://127.0.0.1:3000/health')).ok ? 0 : 1)"]`.
- **Keep `tsconfig.json` in the image**: without its decorator options the start fails with an error such as `undefined is not an object (evaluating 'descriptor.value')`. Bun reads it from the folder where it starts.
- `app.listen(3000)` listens on all addresses. For one machine only, name it: `app.listen(3000, '127.0.0.1')`.
- An executable instead of the sources starts faster and needs less memory, but answers no faster: [AOT and JIT](../notes/aot-and-jit.md).

## Stopping

```ts
app.enableShutdownHooks([], { useProcessExit: true });
```

Without this line process 1 of a container ignores SIGTERM: it goes on until it is killed, with the requests that run. With it, SIGTERM calls `app.close()`: no new connections, up to `shutdownTimeout` (10 seconds) for running requests, then the `onApplicationShutdown()` hooks. `useProcessExit` ends the process after them; otherwise a timer or a connection that is still open holds it until it is killed.

**Give the container longer than `shutdownTimeout`.** Docker waits just as long, 10 seconds, so set `docker stop -t 30` or `stop_grace_period: 30s` in Compose. Kubernetes waits 30 seconds by default.

An open `@Sse()` stream counts as a running request, so `app.close()` waits the whole `shutdownTimeout` for it.

A load balancer may send requests for a few more seconds. Wait for it in `beforeApplicationShutdown()`, while the application still answers and its health check already fails:

```ts
@Injectable()
export class Shutdown implements BeforeApplicationShutdown {
  private isStopping = false;

  assertRunning(): void {
    if (this.isStopping) throw new ServiceUnavailableException();
  }

  async beforeApplicationShutdown(signal?: string): Promise<void> {
    this.isStopping = true;

    // Not for app.close() in a test; longer than the load balancer takes to notice
    if (signal !== undefined) await new Promise((resolve) => setTimeout(resolve, 5000));
  }
}

@Controller('health')
export class HealthController {
  constructor(private readonly shutdown: Shutdown) {}

  @Get()
  check(): object {
    this.shutdown.assertRunning();

    return { status: 'ok' };
  }
}
```

List `Shutdown` in the `providers` of the module. Answers then tell their clients to close the connection, so that the next request goes to another instance. Not so with a `Connection` header of your own, to a client that still sends a large body, and for requests that already run with `return503OnClosing`. `onModuleDestroy()` runs before that, so close what requests need, such as the database, in `onApplicationShutdown()`. `return503OnClosing: true` in the options of `NestFactory.create()` answers what comes in that time with a 503; without the wait it helps little, as the server then stops at once. See [HTTPS and closing](../notes/https.md#closing).

## Behind a proxy

- **Name the proxy in `trustProxy`**, or `req.ip` is that of the proxy, for rate limits and logs too: [Behind a proxy](../notes/proxies.md).
- **Set `idleTimeout` above the idle timeout of the proxy**, in milliseconds. Otherwise the proxy now and then sends a request on a connection that closes at that moment, and answers with a 502. For a proxy that keeps connections for 60 seconds: `new BunAdapter({ idleTimeout: 75_000 })`. Bun counts up to 255 seconds; 0 is no limit.
- **Let the proxy keep its connections open.** nginx needs an `upstream` with `keepalive`, and in the location `proxy_http_version 1.1` and `proxy_set_header Connection ""`.
- **WebSocket** needs the `Upgrade` and `Connection` headers passed on, and `Host` or `trustProxy`, as gateways compare the origin of a page with the host.
- On the same machine a Unix socket saves the way through the network: `app.listen('/run/app.sock')`, see [Listening](../notes/listening.md).

## Several processes

One process uses one core for JavaScript. In a cluster, start more containers. On one Linux machine several processes can share a port:

```ts
await app.listen({ port: 3000, host: '0.0.0.0', reusePort: true });
```

What a process keeps in memory then belongs to one of them: sessions, counters of a rate limiter, scheduled jobs, rooms of gateways. Move it to Redis or a database. Clients of Socket.IO that poll have to reach the same process each time.

## Limits worth a look

| What                        | Default | Raise it for                                       |
| --------------------------- | ------- | -------------------------------------------------- |
| `idleTimeout`               | 10 s    | proxies that keep connections longer, slow clients |
| `bodyTimeout`               | 60 s    | guards that take long before an upload is read     |
| `shutdownTimeout`           | 10 s    | downloads and reports that run longer              |
| `limit` of the body parsers | 100 KB  | larger JSON                                        |

All of them: [Limits and timeouts](../notes/limits.md).
