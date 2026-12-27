import { NestFactory } from '@nestjs/core';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { NodeAdapter } from '@nestjs/platform-node';

import { AppModule } from '../app.module.ts';

const app = await NestFactory.create<NestNodeApplication>(
  AppModule,
  new NodeAdapter({ trustProxy: 'loopback', maxParamLength: 200 }),
);

await app.listen(3000);
