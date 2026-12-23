// Copied from nestjs/nest v12.7.3, integration/route-conflict/src/duplicate/duplicate-b.controller.ts. MIT License, see LICENSE.
import { Controller, Get } from '@nestjs/common';

@Controller()
export class DuplicateBController {
  @Get('users/me')
  me() {
    return { from: 'B' };
  }
}
