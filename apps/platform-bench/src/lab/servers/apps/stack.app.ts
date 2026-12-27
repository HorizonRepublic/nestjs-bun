import compression from 'compression';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';

import { app as session } from '../../../ecosystem/express-session.app.ts';
import type { BenchApp } from '../../../ecosystem/types/bench-app.ts';
import { app as core } from './core.app.ts';

/** What many applications put in front of every route, in the usual order. */
export const app: BenchApp = {
  module: core.module,
  configure: (created): void => {
    created.use(helmet());
    created.enableCors({ origin: 'https://app.example.com', credentials: true });
    created.use(compression());
    created.use(cookieParser());
    session.configure?.(created);
  },
};
