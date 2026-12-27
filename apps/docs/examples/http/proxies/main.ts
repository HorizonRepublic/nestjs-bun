import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

import { AppModule } from './app.module.ts';

const adapter = new BunAdapter({
  trustProxy: 'loopback',
  idleTimeout: 75_000,
});
const app = await NestFactory.create(AppModule, adapter);

await app.listen(3000);
