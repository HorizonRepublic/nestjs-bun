// oxlint-disable-next-line import/no-unassigned-import -- Sentry has to come first, as in its guide
import './sentry-instrument.ts';
import { Controller, Get, Module, Param, Post } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';

import * as Sentry from '@sentry/nestjs';
import { SentryGlobalFilter, SentryModule } from '@sentry/nestjs/setup';

import type { SentryCommand, SentryMessage } from '../types/sentry.ts';
import { Meeting } from './meeting.ts';
import { SentryWorker } from './sentry-worker.ts';
import { TestApp } from './test-app.ts';

const meeting = new Meeting(SentryWorker.crowd);

@Controller('orders')
class OrdersController {
  @Get(':id')
  public async find(@Param('id') id: string): Promise<void> {
    Sentry.setUser({ id });
    Sentry.setTag('order', id);
    await meeting.join();
    Sentry.addBreadcrumb({ message: id });

    throw new RangeError(id);
  }

  @Post(':id/pay')
  public pay(): void {
    throw new RangeError('not paid');
  }
}

@Module({
  imports: [SentryModule.forRoot()],
  controllers: [OrdersController],
  providers: [{ provide: APP_FILTER, useClass: SentryGlobalFilter }],
})
class OrdersModule {}

const run = async (command: SentryCommand): Promise<SentryMessage> => {
  if (command === 'flush') {
    await Sentry.flush();

    return 'flushed';
  }

  const app = await TestApp.start(OrdersModule, TestApp.createAdapter(command.adapter));

  return { origin: await app.getUrl() };
};

const answer = async (command: SentryCommand): Promise<void> => {
  postMessage(await run(command));
};

// A failure is an error of the worker, which the spec hears of
addEventListener('message', ({ data }: MessageEvent<SentryCommand>) => {
  void answer(data);
});
