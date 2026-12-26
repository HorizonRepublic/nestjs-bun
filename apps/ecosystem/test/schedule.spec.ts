import { setInterval } from 'node:timers/promises';

import { Controller, Get, Injectable, Module } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import {
  Cron,
  CronExpression,
  Interval,
  ScheduleModule,
  SchedulerRegistry,
} from '@nestjs/schedule';

import { TestApp } from './testing/test-app.ts';

const period = 2;
const nightly = 'nightly';
let ticks = 0;
let ticked = Promise.withResolvers<void>();

@Injectable()
class CountingTask {
  @Interval(period)
  public tick(): void {
    ticks += 1;
    ticked.resolve();
  }

  @Cron(CronExpression.EVERY_DAY_AT_MIDNIGHT, { name: nightly, timeZone: 'Europe/Kyiv' })
  public clean(): void {
    // Only its plan matters
  }
}

@Controller()
class TaskController {
  constructor(private readonly registry: SchedulerRegistry) {}

  @Get('next')
  public next(): object {
    const { zoneName, hour } = this.registry.getCronJob(nightly).nextDate();

    return { zoneName, hour };
  }
}

@Module({
  imports: [ScheduleModule.forRoot()],
  controllers: [TaskController],
  providers: [CountingTask],
})
class TaskModule {}

describe.each(TestApp.adapters)('@nestjs/schedule on %s', (_name, createAdapter) => {
  let app: INestApplication;

  beforeEach(async () => {
    ticks = 0;
    ticked = Promise.withResolvers();
    app = await TestApp.start(TaskModule, createAdapter());
  });

  afterEach(async () => {
    await app.close();
  });

  it('plans a job in its time zone', async () => {
    expect(await (await TestApp.get(app, '/next')).json()).toEqual({
      zoneName: 'Europe/Kyiv',
      hour: 0,
    });
  });

  it('runs its jobs until the application closes', async () => {
    // Given
    const job = app.get(SchedulerRegistry).getCronJob(nightly);
    const wasActive = job.isActive;

    await ticked.promise;

    // When
    await app.close();

    const ticksAtClose = ticks;
    let ownTicks = 0;

    // A timer with the same period shows that a forgotten one would have run
    for await (const tick of setInterval(period, 1)) {
      ownTicks += tick;

      if (ownTicks === 5) break;
    }

    // Then
    expect(ticks).toBe(ticksAtClose);
    expect([wasActive, job.isActive]).toEqual([true, false]);
  });
});
