import { Controller, Get, Module, Req } from '@nestjs/common';

import cookieParser from 'cookie-parser';

import type { BenchApp } from '../../../ecosystem/types/bench-app.ts';

// Fastify hands middleware the request of Node.js and keeps it as `raw` of its own
interface CookieRequest {
  readonly cookies?: Record<string, string>;
  readonly raw?: CookieRequest;
}

@Controller()
class CookieController {
  @Get('cookies')
  public show(@Req() request: CookieRequest): object {
    return { ...(request.cookies ?? request.raw?.cookies) };
  }
}

@Module({ controllers: [CookieController] })
class CookieModule {}

export const app: BenchApp = {
  module: CookieModule,
  configure: (created): void => {
    created.use(cookieParser());
  },
};
