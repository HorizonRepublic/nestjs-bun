// Copied from nestjs/nest v12.7.3, integration/hello-world/src/app.module.ts. MIT License, see LICENSE.
import { Module } from '@nestjs/common';
import { HelloModule } from './hello/hello.module.js';
import { HostArrayModule } from './host-array/host-array.module.js';
import { HostModule } from './host/host.module.js';

@Module({
  imports: [HelloModule, HostModule, HostArrayModule],
})
export class AppModule {}
