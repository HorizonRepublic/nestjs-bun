import type { NestMiddleware } from '@nestjs/common';

import type { BenchApp } from '../../../ecosystem/types/bench-app.ts';
import { app as core } from './core.app.ts';

const pass: NestMiddleware['use'] = (_request, _response, next) => {
  next();
};

/** Middleware that only goes on, `count` times: what one in the way of a request costs. */
export const createApp = (count: number): BenchApp => ({
  module: core.module,
  configure: (created): void => {
    for (let index = 0; index < count; index++) {
      created.use(pass);
    }
  },
});
