import session from 'express-session';

import { BenchModule } from '../bench.module.ts';
import { BenchCredentials } from './bench-credentials.ts';
import type { BenchApp } from './types/bench-app.ts';

export const app: BenchApp = {
  module: BenchModule,
  configure: (created) => {
    const store = new session.MemoryStore();

    store.set(BenchCredentials.sessionId, { cookie: new session.Cookie() });

    created.use(
      session({
        secret: BenchCredentials.secret,
        store,
        resave: false,
        saveUninitialized: false,
      }),
    );
  },
};
