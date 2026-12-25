// Copied from nestjs/nest v12.7.6, integration/route-conflict/src/wildcard/wildcard.module.ts. MIT License, see LICENSE.
import { Module } from '@nestjs/common';
import { WildcardController } from './wildcard.controller.js';

@Module({
  controllers: [WildcardController],
})
export class WildcardModule {}
