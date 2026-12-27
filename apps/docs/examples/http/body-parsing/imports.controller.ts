import { Controller, Post, Req } from '@nestjs/common';

import type { BunHttpRequest } from '@nestjs-bun/platform';

@Controller('imports')
export class ImportsController {
  // #region read
  @Post()
  async count(@Req() request: BunHttpRequest) {
    let size = 0;

    for await (const chunk of request) size += chunk.length;

    return { size };
  }
  // #endregion
}
