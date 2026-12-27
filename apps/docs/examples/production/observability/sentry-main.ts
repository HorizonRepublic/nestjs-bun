import './instrument.ts';
import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

import { AppModule } from './app.module.ts';

const app = await NestFactory.create(AppModule, new BunAdapter());

app.enableShutdownHooks([], { useProcessExit: true });
await app.listen(3000);
