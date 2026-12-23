// Copied from nestjs/nest v12.7.3, integration/route-conflict/src/duplicate/duplicate.module.ts. MIT License, see LICENSE.
import { Module } from '@nestjs/common';
import { DuplicateAController } from './duplicate-a.controller.js';
import { DuplicateBController } from './duplicate-b.controller.js';

@Module({
  controllers: [DuplicateAController, DuplicateBController],
})
export class DuplicateModule {}
