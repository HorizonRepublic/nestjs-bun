// Copied from nestjs/nest v12.7.3, integration/route-conflict/src/host-pattern/admin.controller.ts. MIT License, see LICENSE.
import { Controller, Get } from '@nestjs/common';

@Controller({ path: 'users', host: 'admin.example.com' })
export class AdminController {
  @Get()
  findAll() {
    return { from: 'admin' };
  }
}
