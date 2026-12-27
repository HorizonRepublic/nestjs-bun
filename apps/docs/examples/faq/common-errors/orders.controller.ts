// #region imports
import type { RawBodyRequest } from '@nestjs/common';
import { Controller, Post, Req } from '@nestjs/common';

import type { BunHttpRequest } from '@nestjs-bun/platform';
// #endregion

@Controller('orders')
export class OrdersController {
  @Post()
  public create(@Req() request: RawBodyRequest<BunHttpRequest>): object {
    return { bytes: request.rawBody?.length ?? 0 };
  }
}
