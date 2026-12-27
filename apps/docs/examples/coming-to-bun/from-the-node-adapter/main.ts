import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

import { AppModule } from './app.module.ts';

const app = await NestFactory.create(
  AppModule,
  new BunAdapter({ trustProxy: 'loopback', maxParamLength: 200 }),
);

await app.listen(3000);
