# @nestjs-bun/platform

NestJS HTTP adapter on `Bun.serve`.

> **Status:** early development. Nothing is published yet, and APIs will change.

```ts
import { NestFactory } from '@nestjs/core';
import { BunAdapter } from '@nestjs-bun/platform';
import type { NestBunApplication } from '@nestjs-bun/platform';

import { AppModule } from './app.module.ts';

const app = await NestFactory.create<NestBunApplication>(AppModule, new BunAdapter());

app.enableShutdownHooks([], { useProcessExit: true });
await app.listen(3000);
```

Run it with `bun src/main.ts`. Controllers, providers, guards, pipes, interceptors, filters and middleware work as on Nest's own adapters.

- [Getting started](https://github.com/HorizonRepublic/nestjs-bun/blob/main/docs/guides/getting-started.md)
- [Moving an application](https://github.com/HorizonRepublic/nestjs-bun/blob/main/docs/guides/migration.md) from Express, Fastify or Node
- [Limits and timeouts](https://github.com/HorizonRepublic/nestjs-bun/blob/main/docs/notes/limits.md): what is refused by default
- [All guides and notes](https://github.com/HorizonRepublic/nestjs-bun/blob/main/docs/README.md)

## Requirements

- [Bun](https://bun.com) 1.5 or newer
- [NestJS](https://nestjs.com) 12.7 or newer

## License

[MIT](https://github.com/HorizonRepublic/nestjs-bun/blob/main/LICENSE)
