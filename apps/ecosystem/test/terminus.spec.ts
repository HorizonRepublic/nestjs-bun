import { Controller, Get, HttpStatus, Module } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import {
  HealthCheck,
  HealthCheckService,
  MemoryHealthIndicator,
  TerminusModule,
} from '@nestjs/terminus';
import type { HealthCheckResult, HealthIndicatorResult } from '@nestjs/terminus';

import { TestApp } from './testing/test-app.ts';

@Controller()
class HealthController {
  public constructor(
    private readonly health: HealthCheckService,
    private readonly memory: MemoryHealthIndicator,
  ) {}

  @Get('healthy')
  @HealthCheck()
  public async checkHealthy(): Promise<HealthCheckResult> {
    return this.health.check([
      async (): Promise<HealthIndicatorResult> => this.memory.checkHeap('heap', Infinity),
    ]);
  }

  @Get('sick')
  @HealthCheck()
  public async checkSick(): Promise<HealthCheckResult> {
    return this.health.check([
      async (): Promise<HealthIndicatorResult> => this.memory.checkHeap('heap', 1),
    ]);
  }
}

@Module({ imports: [TerminusModule.forRoot({ logger: false })], controllers: [HealthController] })
class HealthModule {}

describe.each(TestApp.adapters)('Terminus on %s', (_name, createAdapter) => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await TestApp.start(HealthModule, createAdapter());
  });

  afterAll(async () => {
    await app.close();
  });

  it.each([
    ['/healthy', HttpStatus.OK, 'ok'],
    ['/sick', HttpStatus.SERVICE_UNAVAILABLE, 'error'],
  ])('answers %s with %i', async (path, status, summary) => {
    // When
    const response = await fetch(`${await app.getUrl()}${path}`);

    // Then
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ status: summary });
  });
});
