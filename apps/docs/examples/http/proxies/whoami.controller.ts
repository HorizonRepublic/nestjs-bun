import { Controller, Get, Req } from '@nestjs/common';

import type { BunHttpRequest } from '@nestjs-bun/platform';

@Controller('whoami')
export class WhoamiController {
  @Get()
  show(@Req() request: BunHttpRequest) {
    const { ip, protocol, hostname } = request;

    return { ip, protocol, hostname };
  }
}
