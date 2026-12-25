// Copied from nestjs/nest v12.7.6, integration/nest-application/app-locals/src/app.controller.ts. MIT License, see LICENSE.
import { Controller, Get, Req } from '@nestjs/common';
import { type Request } from 'express';

@Controller()
export class AppController {
  @Get()
  getGlobals(@Req() req: Request) {
    return req.app.locals;
  }
}
