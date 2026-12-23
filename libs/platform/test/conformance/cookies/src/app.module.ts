// Copied from nestjs/nest v12.7.3, integration/cookies/src/app.module.ts. MIT License, see LICENSE.
import { type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { AppController } from './app.controller.js';
import { SessionCookieMiddleware } from './session-cookie.middleware.js';

@Module({
  controllers: [AppController],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(SessionCookieMiddleware).forRoutes(AppController);
  }
}
