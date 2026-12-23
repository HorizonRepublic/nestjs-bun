// Copied from nestjs/nest v12.7.3, integration/hello-world/src/host/host.module.ts. MIT License, see LICENSE.
import { Module } from '@nestjs/common';
import { HostController } from './host.controller.js';
import { HostService } from './host.service.js';
import { UsersService } from './users/users.service.js';

@Module({
  controllers: [HostController],
  providers: [HostService, UsersService],
})
export class HostModule {}
