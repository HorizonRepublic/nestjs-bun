import type { BenchApp } from '../../../ecosystem/types/bench-app.ts';
import { app as core } from './core.app.ts';

export const app: BenchApp = {
  module: core.module,
  configure: (created): void => {
    created.enableCors({ origin: 'https://app.example.com', credentials: true });
  },
};
