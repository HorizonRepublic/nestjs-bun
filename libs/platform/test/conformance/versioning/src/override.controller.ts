// Copied from nestjs/nest v12.7.6, integration/versioning/src/override.controller.ts. MIT License, see LICENSE.
import { Controller, Get, Version } from '@nestjs/common';

@Controller()
export class OverrideController {
  @Version('1')
  @Get('/override')
  overrideV1() {
    return 'Override Version 1';
  }

  @Version('2')
  @Get('/override')
  overrideV2() {
    return 'Override Version 2';
  }
}
