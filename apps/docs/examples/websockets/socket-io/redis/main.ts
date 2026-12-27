import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

import { AppModule } from '../app.module.ts';
import { RedisIoAdapter } from './redis-io.adapter.ts';

const app = await NestFactory.create(AppModule, new BunAdapter());

// #region adapter
app.useWebSocketAdapter(
  await RedisIoAdapter.connect(app, process.env['REDIS_URL'] ?? ''),
);
// #endregion
await app.listen(3000);
