import { join } from 'node:path';

import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';
import type {
  BunHttpRequest,
  BunHttpResponse,
  NextFunction,
} from '@nestjs-bun/platform';

import { AppModule } from './app.module.ts';
import { isMember } from './members.ts';

const app = await NestFactory.create(AppModule, new BunAdapter());

// #region single
app.useStaticAssets(join(import.meta.dirname, 'public', 'icon.svg'), {
  prefix: '/favicon.ico',
});
// #endregion

// #region protect
app.use(
  '/members',
  (request: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
    if (isMember(request)) next();
    else response.sendStatus(401);
  },
);

app.useStaticAssets(join(import.meta.dirname, 'members'), { prefix: '/members' });
// #endregion

await app.listen(3000);
