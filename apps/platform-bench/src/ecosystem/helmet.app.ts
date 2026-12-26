import helmet from 'helmet';

import { BenchModule } from '../bench.module.ts';
import type { BenchApp } from './types/bench-app.ts';

export const app: BenchApp = {
  module: BenchModule,
  configure: (created) => {
    created.use(helmet());
  },
};
