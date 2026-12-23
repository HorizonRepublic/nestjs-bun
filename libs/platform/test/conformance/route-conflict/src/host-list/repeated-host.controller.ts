// Copied from nestjs/nest v12.7.3, integration/route-conflict/src/host-list/repeated-host.controller.ts. MIT License, see LICENSE.
import { Controller, Get } from '@nestjs/common';

@Controller({ host: ['a.example.com', 'a.example.com'] })
export class RepeatedHostController {
  @Get('users/me')
  me() {
    return { from: 'repeated' };
  }
}
