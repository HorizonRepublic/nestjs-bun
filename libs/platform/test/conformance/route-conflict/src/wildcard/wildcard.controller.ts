// Copied from nestjs/nest v12.7.6, integration/route-conflict/src/wildcard/wildcard.controller.ts. MIT License, see LICENSE.
import { Controller, Get, Param } from '@nestjs/common';

@Controller('files')
export class WildcardController {
  @Get('*path')
  catchAll() {
    return { handler: 'catchAll' };
  }

  @Get(':fileId')
  byId(@Param('fileId') fileId: string) {
    return { handler: 'byId', fileId };
  }

  @Get('readme')
  readme() {
    return { handler: 'readme' };
  }
}
