import { Controller, Get, Req } from '@nestjs/common';

import type { BunHttpRequest } from '@nestjs-bun/platform';

@Controller('agent')
export class AgentController {
  @Get()
  show(@Req() request: BunHttpRequest) {
    return { path: request.path, agent: request.get('user-agent') };
  }
}
