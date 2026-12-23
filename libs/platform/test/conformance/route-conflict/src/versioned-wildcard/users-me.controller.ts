// Copied from nestjs/nest v12.7.3, integration/route-conflict/src/versioned-wildcard/users-me.controller.ts. MIT License, see LICENSE.
import { Controller, Get } from '@nestjs/common';

@Controller({ path: 'users', version: '1' })
export class UsersMeController {
  @Get('me')
  me() {
    return { handler: 'me' };
  }
}
