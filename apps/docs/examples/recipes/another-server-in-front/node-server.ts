// oxlint-disable-next-line no-restricted-imports -- the page is about this server
import { createServer } from 'node:http';

import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

import { AppModule } from './app.module.ts';

// #region create
const app = await NestFactory.create(AppModule, new BunAdapter());

await app.init();

createServer(app.getHttpAdapter().getInstance()).listen(3000);
// #endregion
