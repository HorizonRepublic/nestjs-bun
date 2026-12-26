import * as Sentry from '@sentry/nestjs';

// Everything but the network: what is told to Sentry goes nowhere
Sentry.init({
  dsn: 'http://public@127.0.0.1/1',
  tracesSampleRate: 0.1,
  transport: (options) =>
    Sentry.createTransport(options, () => Promise.resolve({ statusCode: 200 })),
});
