import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';
import { BunIoAdapter } from '@nestjs-bun/platform-socket.io';

import { CatsGateway } from './cats.gateway.ts';

@Module({ providers: [CatsGateway] })
class AppModule {}

const app = await NestFactory.create(AppModule, new BunAdapter());

app.useWebSocketAdapter(new BunIoAdapter(app, { maxConcurrentMessages: 100 }));
await app.listen(3000);
