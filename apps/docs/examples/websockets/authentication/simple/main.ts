import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';
import { BunWsAdapter } from '@nestjs-bun/platform-ws';

import { CallbackGateway } from './callback.gateway.ts';
import { CatsGateway } from './cats.gateway.ts';

@Module({ providers: [CatsGateway, CallbackGateway] })
class AppModule {}

const app = await NestFactory.create(AppModule, new BunAdapter());

app.useWebSocketAdapter(new BunWsAdapter(app));
await app.listen(3000);
