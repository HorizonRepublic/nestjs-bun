import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';
import { BunWsAdapter } from '@nestjs-bun/platform-ws';

import { AppModule } from './app.module.ts';

const app = await NestFactory.create(AppModule, new BunAdapter());

const allowedOrigins = ['https://app.example.com'];

app.useWebSocketAdapter(new BunWsAdapter(app, { allowedOrigins }));

await app.listen(3000);
