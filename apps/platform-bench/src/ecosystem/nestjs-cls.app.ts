import { Module } from '@nestjs/common';

import { ClsModule } from 'nestjs-cls';

import { BenchModule } from '../bench.module.ts';
import type { BenchApp } from './types/bench-app.ts';

@Module({
  imports: [
    BenchModule,
    ClsModule.forRoot({ global: true, middleware: { mount: true, generateId: true } }),
  ],
})
class ContextModule {}

export const app: BenchApp = { module: ContextModule };
