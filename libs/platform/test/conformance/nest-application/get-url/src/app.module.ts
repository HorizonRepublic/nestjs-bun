// Copied from nestjs/nest v12.7.6, integration/nest-application/get-url/src/app.module.ts. MIT License, see LICENSE.
import { Module } from '@nestjs/common';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';

@Module({
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
