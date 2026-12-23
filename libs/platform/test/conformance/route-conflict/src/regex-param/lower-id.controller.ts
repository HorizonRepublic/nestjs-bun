// Copied from nestjs/nest v12.7.3, integration/route-conflict/src/regex-param/lower-id.controller.ts. MIT License, see LICENSE.
import { Controller, Get } from '@nestjs/common';

@Controller('Users')
export class LowerIdController {
  @Get(':id([a-z]+)')
  byLowerId() {
    return { handler: 'lower' };
  }
}
