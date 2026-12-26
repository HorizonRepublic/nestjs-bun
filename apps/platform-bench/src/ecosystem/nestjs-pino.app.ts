import { Module } from '@nestjs/common';

import { LoggerModule } from 'nestjs-pino';

import { BenchModule } from '../bench.module.ts';
import type { BenchApp } from './types/bench-app.ts';

// Each request writes its line to stdout, which the runner of the benchmark drops
@Module({ imports: [BenchModule, LoggerModule.forRoot()] })
class LoggedModule {}

export const app: BenchApp = { module: LoggedModule };
