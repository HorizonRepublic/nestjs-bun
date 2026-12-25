// Copied from nestjs/nest v12.7.6, integration/route-conflict/src/app.module.ts. MIT License, see LICENSE.
import { Module } from '@nestjs/common';
import { MultiUserModule } from './multi-user/multi-user.module.js';

@Module({
  imports: [MultiUserModule],
})
export class AppModule {}
