// Copied from nestjs/nest v12.7.3, integration/versioning/src/neutral-middleware.controller.ts. MIT License, see LICENSE.
import { Controller, Get, VERSION_NEUTRAL } from '@nestjs/common';

@Controller({
  path: 'middleware',
  version: VERSION_NEUTRAL,
})
export class VersionNeutralMiddlewareController {
  @Get('/neutral')
  neutral() {
    return 'Neutral';
  }
}
