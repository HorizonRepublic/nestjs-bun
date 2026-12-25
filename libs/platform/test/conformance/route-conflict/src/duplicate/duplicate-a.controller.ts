// Copied from nestjs/nest v12.7.6, integration/route-conflict/src/duplicate/duplicate-a.controller.ts. MIT License, see LICENSE.
import { Controller, Get } from '@nestjs/common';

@Controller()
export class DuplicateAController {
  @Get('users/me')
  me() {
    return { from: 'A' };
  }
}
