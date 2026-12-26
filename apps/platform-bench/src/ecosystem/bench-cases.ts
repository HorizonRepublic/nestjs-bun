import { BenchCredentials } from './bench-credentials.ts';
import type { BenchCase } from './types/bench-case.ts';

const json: BenchCase = { route: { path: '/json' } };

const item: BenchCase = {
  route: { path: '/items', script: `${import.meta.dir}/../../scripts/post-echo.lua` },
};

/** Packages by the name of their `.app.ts` file, each with the request that makes it work. */
export const benchCases: Readonly<Record<string, BenchCase>> = {
  plain: json,
  helmet: json,
  compression: { route: { path: '/cats', headers: { 'accept-encoding': 'gzip' } } },
  'express-session': {
    route: { path: '/json', headers: { cookie: BenchCredentials.createSessionCookie() } },
  },
  'passport-jwt': {
    route: {
      path: '/profile',
      headers: { authorization: `Bearer ${BenchCredentials.createToken()}` },
    },
  },
  throttler: json,
  'class-validator': item,
  zod: item,
  'nestjs-cls': json,
  'nestjs-pino': json,
  sentry: { ...json, preload: Bun.fileURLToPath(import.meta.resolve('@sentry/bun/import')) },
};
