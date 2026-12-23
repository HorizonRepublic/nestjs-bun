// Copied from nestjs/nest v12.7.3, integration/versioning/src/neutral.controller.ts. MIT License, see LICENSE.
import { Controller, Get, VERSION_NEUTRAL } from '@nestjs/common';

@Controller({
  version: VERSION_NEUTRAL,
})
export class VersionNeutralController {
  @Get('/neutral')
  neutral() {
    return 'Neutral';
  }
}
