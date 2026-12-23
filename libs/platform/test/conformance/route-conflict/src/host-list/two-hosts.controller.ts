// Copied from nestjs/nest v12.7.3, integration/route-conflict/src/host-list/two-hosts.controller.ts. MIT License, see LICENSE.
import { Controller, Get } from '@nestjs/common';

@Controller({ host: ['a.example.com', 'b.example.com'] })
export class TwoHostsController {
  @Get('users/me')
  me() {
    return { from: 'two-hosts' };
  }
}
