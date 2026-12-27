import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

import { AppModule } from './app.module.ts';

const app = await NestFactory.create(AppModule, new BunAdapter());

app.enableShutdownHooks([], { useProcessExit: true });
// #region listen
await app.listen({ port: 3000, host: '0.0.0.0', reusePort: true });
// #endregion
