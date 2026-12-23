// Copied from nestjs/nest v12.7.3, integration/nest-application/observable-response/src/app.module.ts. MIT License, see LICENSE.
import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { AppController, RecordingExceptionFilter } from './app.controller.js';

@Module({
  controllers: [AppController],
  providers: [{ provide: APP_FILTER, useClass: RecordingExceptionFilter }],
})
export class AppModule {}
