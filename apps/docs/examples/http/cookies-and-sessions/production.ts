/* oxlint-disable no-restricted-imports -- the store takes this client only, not Bun.redis */

// #region main
import { NestFactory } from '@nestjs/core';

import { RedisStore } from 'connect-redis';
import session from 'express-session';
import { createClient } from 'redis';

import { BunAdapter } from '@nestjs-bun/platform';

import { AppModule } from './app.module.ts';

const { SESSION_SECRET, REDIS_URL } = process.env;

if (!SESSION_SECRET || !REDIS_URL) {
  throw new TypeError('Set SESSION_SECRET and REDIS_URL.');
}

const redis = createClient({ url: REDIS_URL });

redis.on('error', console.error);
await redis.connect();

const app = await NestFactory.create(
  AppModule,
  new BunAdapter({ trustProxy: 'loopback' }),
);

app.use(
  session({
    store: new RedisStore({ client: redis }),
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: { sameSite: 'lax', secure: true, maxAge: 24 * 60 * 60 * 1000 },
  }),
);

await app.listen(3000);
// #endregion
