// Copied from nestjs/nest v12.7.6, integration/route-conflict/src/path-syntax/optional-group.controller.ts. MIT License, see LICENSE.
import { Controller, Get, Param } from '@nestjs/common';

@Controller()
export class OptionalGroupController {
  @Get('users{/:userId}')
  find(@Param('userId') userId?: string) {
    return { handler: 'find', userId };
  }

  @Get('users/:userId')
  byId(@Param('userId') userId: string) {
    return { handler: 'byId', userId };
  }
}
