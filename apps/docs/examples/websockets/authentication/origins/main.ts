import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

import { AppModule } from '../app.module.ts';
import { SessionWsAdapter } from '../session-ws.adapter.ts';

const app = await NestFactory.create(AppModule, new BunAdapter());

// #region adapter
app.useWebSocketAdapter(
  new SessionWsAdapter(app, {
    allowedOrigins: ['https://app.example.com'],
  }),
);
// #endregion
await app.listen(3000);
