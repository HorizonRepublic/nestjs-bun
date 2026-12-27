import { NestFactory } from '@nestjs/core';

import serverless from 'serverless-http';

import { BunAdapter } from '@nestjs-bun/platform';

import { AppModule } from './app.module.ts';

const app = await NestFactory.create(AppModule, new BunAdapter());

await app.init();

export const handler = serverless(app.getHttpAdapter().getInstance());
