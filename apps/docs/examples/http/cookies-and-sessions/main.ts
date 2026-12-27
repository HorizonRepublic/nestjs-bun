import { NestFactory } from '@nestjs/core';

import session from 'express-session';

import { BunAdapter } from '@nestjs-bun/platform';

import { AppModule } from './app.module.ts';

const { SESSION_SECRET } = process.env;

if (!SESSION_SECRET) {
  throw new TypeError('Set SESSION_SECRET to a long random text.');
}

const app = await NestFactory.create(AppModule, new BunAdapter());

app.use(
  session({
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: { sameSite: 'lax', secure: 'auto' },
  }),
);

await app.listen(3000);
