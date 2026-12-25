// Copied from nestjs/nest v12.7.6, integration/route-conflict/src/host-pattern/tenant.controller.ts. MIT License, see LICENSE.
import { Controller, Get } from '@nestjs/common';

@Controller({ path: 'users', host: ':tenant.example.com' })
export class TenantController {
  @Get()
  findAll() {
    return { from: 'tenant' };
  }
}
