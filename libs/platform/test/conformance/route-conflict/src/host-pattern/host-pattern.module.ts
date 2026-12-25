// Copied from nestjs/nest v12.7.6, integration/route-conflict/src/host-pattern/host-pattern.module.ts. MIT License, see LICENSE.
import { Module } from '@nestjs/common';
import { AdminController } from './admin.controller.js';
import { TenantController } from './tenant.controller.js';

@Module({
  controllers: [TenantController, AdminController],
})
export class HostPatternModule {}
