import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

import { AppModule } from './app.module.ts';
import { readSession } from './read-session.ts';
import { SessionWsAdapter } from './session-ws.adapter.ts';

const app = await NestFactory.create(AppModule, new BunAdapter());

// #region use
app.use(readSession);
app.useWebSocketAdapter(new SessionWsAdapter(app));
// #endregion
await app.listen(3000);
