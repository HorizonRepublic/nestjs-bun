// Copied from nestjs/nest v12.7.6, integration/nest-application/raw-body/src/express.module.ts. MIT License, see LICENSE.
import { Module } from '@nestjs/common';
import { ExpressController } from './express.controller.js';

@Module({
  controllers: [ExpressController],
})
export class ExpressModule {}
