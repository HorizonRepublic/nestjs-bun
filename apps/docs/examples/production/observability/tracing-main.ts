import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

import { CatsModule } from './cats.module.ts';
import { traceRequest } from './trace-request.ts';

const app = await NestFactory.create(CatsModule, new BunAdapter());

// #region use
app.use(traceRequest);
// #endregion
await app.listen(3000);
