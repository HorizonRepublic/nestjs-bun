import * as Sentry from '@sentry/nestjs';

Sentry.init({
  dsn: process.env['SENTRY_DSN'],
  tracesSampleRate: Number(process.env['SAMPLE_RATE'] ?? 0.1),
});
