// Copied from nestjs/nest v12.7.6, integration/versioning/src/multiple.controller.ts. MIT License, see LICENSE.
import { Controller, Get } from '@nestjs/common';

@Controller({
  version: ['1', '2'],
})
export class MultipleVersionController {
  @Get('/multiple')
  multiple() {
    return 'Multiple Versions 1 or 2';
  }
}
