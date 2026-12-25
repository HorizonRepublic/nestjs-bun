// Copied from nestjs/nest v12.7.6, integration/route-conflict/src/regex-param/upper-id.controller.ts. MIT License, see LICENSE.
import { Controller, Get } from '@nestjs/common';

@Controller('users')
export class UpperIdController {
  @Get(':id([A-Z]+)')
  byUpperId() {
    return { handler: 'upper' };
  }
}
