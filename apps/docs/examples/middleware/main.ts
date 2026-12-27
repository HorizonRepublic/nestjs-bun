import { NestFactory } from '@nestjs/core';

import helmet from 'helmet';

import { BunAdapter } from '@nestjs-bun/platform';

import { AppModule } from './app.module.ts';

const app = await NestFactory.create(AppModule, new BunAdapter());

app.use(helmet());

await app.listen(3000);
