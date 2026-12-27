import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';
import { BunIoAdapter } from '@nestjs-bun/platform-socket.io';
import { BunSubscriptionServer } from '@nestjs-bun/platform-ws';

import { AppModule } from '../app.module.ts';

const app = await NestFactory.create(AppModule, new BunAdapter());

// #region attach
app.useWebSocketAdapter(new BunIoAdapter(app));
BunSubscriptionServer.attach(app, {
  allowedOrigins: ['https://app.example.com'],
});
// #endregion
await app.listen(3000);
