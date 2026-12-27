import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

import { AppModule } from './app.module.ts';

const adapter = new BunAdapter({ trustProxy: true });
const app = await NestFactory.create(AppModule, adapter);

app.enableShutdownHooks([], { useProcessExit: true });
await app.listen('/run/cats/app.sock');
