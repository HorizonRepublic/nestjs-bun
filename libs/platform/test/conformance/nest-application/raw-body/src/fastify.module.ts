// Copied from nestjs/nest v12.7.6, integration/nest-application/raw-body/src/fastify.module.ts. MIT License, see LICENSE.
import { Module } from '@nestjs/common';
import { FastifyController } from './fastify.controller.js';

@Module({
  controllers: [FastifyController],
})
export class FastifyModule {}
