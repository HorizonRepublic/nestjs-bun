import { NestFactory } from '@nestjs/core';

import compression from 'compression';

import { BunAdapter } from '@nestjs-bun/platform';

import { AppModule } from './app.module.ts';

const app = await NestFactory.create(AppModule, new BunAdapter());

app.use(compression());

await app.listen(3000);
