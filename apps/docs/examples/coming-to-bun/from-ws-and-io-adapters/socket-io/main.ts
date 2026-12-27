import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';
import { BunIoAdapter } from '@nestjs-bun/platform-socket.io';

import { AppModule } from './app.module.ts';

const app = await NestFactory.create(AppModule, new BunAdapter());

app.useWebSocketAdapter(new BunIoAdapter(app));

await app.listen(3000);
