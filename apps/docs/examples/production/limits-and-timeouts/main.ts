import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

import { AppModule } from './app.module.ts';

// #region options
const adapter = new BunAdapter({
  idleTimeout: 75_000,
  bodyTimeout: 120_000,
  shutdownTimeout: 30_000,
  maxParamLength: 500,
});
const app = await NestFactory.create(AppModule, adapter);

app.useBodyParser('json', { limit: '1mb' });
// #endregion

await app.listen(3000);
