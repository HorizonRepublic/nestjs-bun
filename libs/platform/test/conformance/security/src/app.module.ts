// Copied from nestjs/nest v12.7.6, integration/security/src/app.module.ts. MIT License, see LICENSE.
import { type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { AnswerMiddleware } from './answer.middleware.js';
import { AppController } from './app.controller.js';
import { HooksController } from './hooks.controller.js';

@Module({
  controllers: [AppController, HooksController],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(AnswerMiddleware).forRoutes('middleware');
  }
}
