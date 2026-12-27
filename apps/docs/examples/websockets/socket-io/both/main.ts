import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

import { BothAdapter } from './both.adapter.ts';
import { CatsGateway, DogsGateway } from './gateways.ts';

@Module({ providers: [CatsGateway, DogsGateway] })
class AppModule {}

const app = await NestFactory.create(AppModule, new BunAdapter());

// #region adapter
app.useWebSocketAdapter(new BothAdapter(app));
// #endregion
await app.listen(3000);
