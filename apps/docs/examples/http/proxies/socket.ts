import { chmod } from 'node:fs/promises';

import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

import { AppModule } from './app.module.ts';

const adapter = new BunAdapter({ trustProxy: true, idleTimeout: 75_000 });
const app = await NestFactory.create(AppModule, adapter);

// #region listen
await app.listen('/run/cats/app.sock');
await chmod('/run/cats/app.sock', 0o666);
// #endregion
