import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

import { AppModule } from './app.module.ts';

// #region create
const adapter = new BunAdapter({ shutdownTimeout: 60_000 });
const app = await NestFactory.create(AppModule, adapter);
// #endregion

app.enableShutdownHooks([], { useProcessExit: true });
await app.listen(3000);
