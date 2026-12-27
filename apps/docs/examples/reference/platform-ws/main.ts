import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';
import { BunWsAdapter } from '@nestjs-bun/platform-ws';

import { CatsGateway } from './cats.gateway.ts';

@Module({ providers: [CatsGateway] })
class AppModule {}

const app = await NestFactory.create(AppModule, new BunAdapter());

app.useWebSocketAdapter(new BunWsAdapter(app, { idleTimeout: 60_000 }));
await app.listen(3000);
