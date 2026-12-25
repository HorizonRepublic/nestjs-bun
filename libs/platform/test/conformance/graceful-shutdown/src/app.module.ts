// Copied from nestjs/nest v12.7.6, integration/graceful-shutdown/src/app.module.ts. MIT License, see LICENSE.
import { Module } from '@nestjs/common';
import { AppController } from './app.controller.js';

@Module({
  controllers: [AppController],
})
export class AppModule {}
