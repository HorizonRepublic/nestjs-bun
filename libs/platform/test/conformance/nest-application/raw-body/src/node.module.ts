// Copied from nestjs/nest v12.7.6, integration/nest-application/raw-body/src/node.module.ts. MIT License, see LICENSE.
import { Module } from '@nestjs/common';
import { NodeController } from './node.controller.js';

@Module({
  controllers: [NodeController],
})
export class NodeModule {}
