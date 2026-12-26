// oxlint-disable-next-line import/no-unassigned-import -- Sentry has to come first, as in its guide
import './sentry-instrument.ts';
import { Module } from '@nestjs/common';

import { SentryModule } from '@sentry/nestjs/setup';

import { BenchModule } from '../bench.module.ts';
import type { BenchApp } from './types/bench-app.ts';

@Module({ imports: [SentryModule.forRoot(), BenchModule] })
class TracedModule {}

export const app: BenchApp = { module: TracedModule };
