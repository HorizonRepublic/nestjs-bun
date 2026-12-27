import { NestFactory } from '@nestjs/core';

import * as qs from 'qs';

import { BunAdapter } from '@nestjs-bun/platform';

import { AppModule } from './app.module.ts';

const adapter = new BunAdapter({
  querystringParser: (query) => qs.parse(query, { arrayLimit: 1000 }),
});

const app = await NestFactory.create(AppModule, adapter);

await app.listen(3000);
