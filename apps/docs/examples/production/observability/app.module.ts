import { Controller, Get, Module, Param } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';

import { SentryGlobalFilter, SentryModule } from '@sentry/nestjs/setup';

import { FlushTraces } from './flush-traces.ts';

@Controller('cats')
export class CatsController {
  @Get(':name')
  find(@Param('name') name: string) {
    throw new TypeError(`${name} has run away`);
  }
}

@Module({
  imports: [SentryModule.forRoot()],
  controllers: [CatsController],
  providers: [FlushTraces, { provide: APP_FILTER, useClass: SentryGlobalFilter }],
})
export class AppModule {}
