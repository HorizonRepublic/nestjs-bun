// Copied from nestjs/nest v12.7.3, integration/route-conflict/src/percent-encoded/percent-encoded.module.ts. MIT License, see LICENSE.
import { Module } from '@nestjs/common';
import { LowerHexController } from './lower-hex.controller.js';
import { UpperHexController } from './upper-hex.controller.js';

@Module({
  controllers: [UpperHexController, LowerHexController],
})
export class PercentEncodedModule {}
