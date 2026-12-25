// Copied from nestjs/nest v12.7.6, integration/route-conflict/src/regex-param/regex-param.module.ts. MIT License, see LICENSE.
import { Module } from '@nestjs/common';
import { LowerIdController } from './lower-id.controller.js';
import { UpperIdController } from './upper-id.controller.js';

@Module({
  controllers: [UpperIdController, LowerIdController],
})
export class RegexParamModule {}
