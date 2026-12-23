// Copied from nestjs/nest v12.7.3, integration/route-conflict/src/path-case/upper-users.controller.ts. MIT License, see LICENSE.
import { Controller, Get } from '@nestjs/common';

@Controller('Users')
export class UpperUsersController {
  @Get()
  upper() {
    return { handler: 'upper' };
  }
}
