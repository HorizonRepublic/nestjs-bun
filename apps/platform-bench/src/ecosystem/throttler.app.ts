import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';

import { BenchModule } from '../bench.module.ts';
import type { BenchApp } from './types/bench-app.ts';

@Module({
  imports: [BenchModule, ThrottlerModule.forRoot([{ ttl: 1000, limit: Number.MAX_SAFE_INTEGER }])],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
class LimitedModule {}

export const app: BenchApp = { module: LimitedModule };
