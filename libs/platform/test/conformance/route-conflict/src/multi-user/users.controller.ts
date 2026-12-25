// Copied from nestjs/nest v12.7.6, integration/route-conflict/src/multi-user/users.controller.ts. MIT License, see LICENSE.
import { Controller, Get, Param } from '@nestjs/common';

@Controller('users')
export class UsersController {
  @Get(':userId')
  byId(@Param('userId') userId: string) {
    return { handler: 'byId', userId };
  }

  @Get('me')
  me() {
    return { handler: 'me' };
  }
}
