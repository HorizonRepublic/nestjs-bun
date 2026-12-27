import { Controller, Get, Module, Param, Req } from '@nestjs/common';

import type { BunHttpRequest } from '@nestjs-bun/platform';

import { HealthController } from './health.controller.ts';

@Controller()
export class CatsController {
  @Get('cats/:name')
  find(@Param('name') name: string) {
    return { name, breed: 'Maine Coon' };
  }

  @Get('whoami')
  tell(@Req() { ip, protocol, hostname }: BunHttpRequest) {
    return { ip, protocol, hostname };
  }
}

@Module({ controllers: [CatsController, HealthController] })
export class AppModule {}
