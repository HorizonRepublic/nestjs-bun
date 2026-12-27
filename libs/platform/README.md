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

Run it with `bun src/main.ts`. Controllers, providers, guards, pipes, interceptors, filters and middleware work as they do on Nest's own adapters.

The [documentation](https://github.com/HorizonRepublic/nestjs-bun/tree/main/apps/docs) covers the first steps, moving from the Express, Fastify or Node adapter, and all the options.

## Requirements

- [Bun](https://bun.com) 1.5 or newer
- [NestJS](https://nestjs.com) 12.7 or newer

## License

[MIT](https://github.com/HorizonRepublic/nestjs-bun/blob/main/LICENSE)
