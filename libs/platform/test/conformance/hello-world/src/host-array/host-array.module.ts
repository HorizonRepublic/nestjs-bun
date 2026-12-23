// Copied from nestjs/nest v12.7.3, integration/hello-world/src/host-array/host-array.module.ts. MIT License, see LICENSE.
import { Module } from '@nestjs/common';
import { HostArrayController } from './host-array.controller.js';
import { HostArrayService } from './host-array.service.js';
import { UsersService } from './users/users.service.js';

@Module({
  controllers: [HostArrayController],
  providers: [HostArrayService, UsersService],
})
export class HostArrayModule {}
