import helmet from 'helmet';
import { parse } from 'qs';

import { BunAdapter } from '@nestjs-bun/platform';
import type { NestBunApplication } from '@nestjs-bun/platform';

export const createAdapter = () => new BunAdapter({ trustProxy: 'loopback' });

export const setUp = (app: NestBunApplication) => {
  app.use(helmet());

  app.useBodyParser('urlencoded', {
    parser: (text) => parse(text, { arrayLimit: 1000, depth: 32 }),
  });
};
