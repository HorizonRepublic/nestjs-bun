// Copied from nestjs/nest v12.7.3, integration/route-conflict/src/same-shape/same-shape.module.ts. MIT License, see LICENSE.
import { Module } from '@nestjs/common';
import { AccountsController } from './accounts.controller.js';

@Module({
  controllers: [AccountsController],
})
export class SameShapeModule {}
