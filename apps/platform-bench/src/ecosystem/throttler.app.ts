import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';

import { BenchModule } from '../bench.module.ts';
import type { BenchApp } from './types/bench-app.ts';

// The load comes from one address, whose hits the package would go over on each request
const clients = 10_000;
let requests = 0;

@Module({
  imports: [
    BenchModule,
    ThrottlerModule.forRoot({
      throttlers: [{ ttl: 1000, limit: clients }],

      // With the address, as by default
      getTracker: ({ ip }: { ip: string }): string => `${ip} ${requests++ % clients}`,
    }),
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
class LimitedModule {}

export const app: BenchApp = { module: LimitedModule };
