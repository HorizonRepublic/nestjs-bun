// Copied from nestjs/nest v12.7.6, integration/route-conflict/src/path-syntax/mixed-segment.controller.ts. MIT License, see LICENSE.
import { Controller, Get, Param } from '@nestjs/common';

@Controller('releases')
export class MixedSegmentController {
  @Get('v:version')
  byVersion(@Param('version') version: string) {
    return { handler: 'byVersion', version };
  }

  @Get('v1')
  v1() {
    return { handler: 'v1' };
  }
}
