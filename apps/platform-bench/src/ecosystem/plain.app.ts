import { BenchModule } from '../bench.module.ts';
import type { BenchApp } from './types/bench-app.ts';

/** No package at all: what those with the same request, `GET /json`, cost is the difference from it. */
export const app: BenchApp = { module: BenchModule };
