import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

import { AppModule } from './app.module.ts';

// #region options
const adapter = new BunAdapter({ trustProxy: 'loopback', idleTimeout: 75_000 });

const app = await NestFactory.create(AppModule, adapter, { rawBody: true });
// #endregion

await app.listen(3000);
