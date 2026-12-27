import { NestFactory } from '@nestjs/core';

import * as qs from 'qs';

import { BunAdapter } from '@nestjs-bun/platform';

import { AppModule } from './app.module.ts';

// #region raw
const app = await NestFactory.create(AppModule, new BunAdapter(), {
  rawBody: true,
});
// #endregion

// #region limit
app.useBodyParser('json', { limit: '1mb' });
// #endregion

// #region forms
app.useBodyParser('urlencoded', {
  parser: (text) => qs.parse(text, { arrayLimit: 1000 }),
});
// #endregion

// #region types
app.useBodyParser('text');
app.useBodyParser('raw', { type: 'image/*', limit: '5mb' });
// #endregion

await app.listen(3000);
