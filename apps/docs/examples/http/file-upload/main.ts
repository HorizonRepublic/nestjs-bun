import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

import { AppModule } from './app.module.ts';

// #region time
const adapter = new BunAdapter({ bodyTimeout: 120_000 });
// #endregion

const app = await NestFactory.create(AppModule, adapter);

// #region size
app.useBodyParser('raw', { type: () => false, limit: '1gb' });
// #endregion

await app.listen(3000);
