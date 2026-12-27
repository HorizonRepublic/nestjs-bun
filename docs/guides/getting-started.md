# Getting started

A Nest application on Bun's own HTTP server. You need [Bun](https://bun.com) 1.5 or newer and [NestJS](https://nestjs.com) 12.7 or newer; Node.js is not needed.

> Nothing is published yet, so the commands below work only after the first release.

## A new application

```sh
bun init -y
bun add @nestjs/common @nestjs/core @nestjs-bun/platform reflect-metadata rxjs
```

Nest reads the types of constructor parameters, which needs two options in `tsconfig.json`:

```json
{
  "compilerOptions": {
    "experimentalDecorators": true,
    "emitDecoratorMetadata": true
  }
}
```

`src/main.ts`:

```ts
import 'reflect-metadata';

import { Controller, Get, Module, Param } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { BunAdapter } from '@nestjs-bun/platform';
import type { NestBunApplication } from '@nestjs-bun/platform';

@Controller('cats')
class CatsController {
  @Get(':name')
  greet(@Param('name') name: string): object {
    return { hello: name };
  }
}

@Module({ controllers: [CatsController] })
class AppModule {}

const app = await NestFactory.create<NestBunApplication>(AppModule, new BunAdapter());

app.enableShutdownHooks([], { useProcessExit: true });
await app.listen(3000);
```

```sh
bun src/main.ts                       # run it
bun --watch src/main.ts               # and restart after each change
curl http://localhost:3000/cats/Tom   # {"hello":"Tom"}
```

Bun runs TypeScript as it is, so there is no build step. Check the types with `tsc --noEmit` or in the editor.

An interface or a type in a decorated method, such as that of a `@Req()`, needs `import type`: without it the start fails with `Export named '...' not found in module`. A class that Nest has to inject is the other way round: `import { CatsService }`, not `import type { CatsService }`. `tsc --noEmit --isolatedModules --module preserve --moduleResolution bundler` finds the first kind.

## Gateways

| Clients speak                      | Package                          | Then                                             |
| ---------------------------------- | -------------------------------- | ------------------------------------------------ |
| WebSocket, as every browser does   | `@nestjs-bun/platform-ws`        | `app.useWebSocketAdapter(new BunWsAdapter(app))` |
| Socket.IO, with `socket.io-client` | `@nestjs-bun/platform-socket.io` | `app.useWebSocketAdapter(new BunIoAdapter(app))` |

Both need `@nestjs/websockets`; the second also `@nestjs/platform-socket.io` and `socket.io`. Pages of other hosts may not connect until you list them: see [WebSockets](../notes/websockets.md) and [Socket.IO](../notes/socket-io.md).

## What is different from what you may expect

- **Bodies above 100 KB get a 413**, and a silent client is dropped after 10 seconds: [Limits and timeouts](../notes/limits.md).
- **`user[name]=John` is not nested**, in queries and forms: [Query strings](../notes/query-strings.md), [Forms](../notes/forms.md).
- **`req.ip` is the peer** until you say which proxies to trust: [Behind a proxy](../notes/proxies.md).
- **An unknown option stops the start**, as a mistyped one would do nothing without a word.

Next: [move an application](migration.md), [deploy it](deployment.md), [make it fast](performance.md).
