import { Module } from '@nestjs/common';
import type { MiddlewareConsumer, NestModule } from '@nestjs/common';

import compression from 'compression';

import { CatsController } from './cats.controller.ts';

// #region module
@Module({ controllers: [CatsController] })
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(compression()).exclude('files/*path').forRoutes('*path');
  }
}
// #endregion
