// Copied from nestjs/nest v12.7.6, integration/route-conflict/src/host-list/host-list.module.ts. MIT License, see LICENSE.
import { Module } from '@nestjs/common';
import { RepeatedHostController } from './repeated-host.controller.js';
import { TwoHostsController } from './two-hosts.controller.js';

@Module({
  controllers: [RepeatedHostController, TwoHostsController],
})
export class HostListModule {}
