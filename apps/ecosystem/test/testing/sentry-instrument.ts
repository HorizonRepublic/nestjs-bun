import * as Sentry from '@sentry/nestjs';

import type { SentryMessage } from '../types/sentry.ts';

const tell = (message: SentryMessage): void => {
  postMessage(message);
};

// As an application does it before anything else is loaded, but for the transport
Sentry.init({
  dsn: 'http://public@127.0.0.1/1',
  tracesSampleRate: 1,
  transport: (options) =>
    Sentry.createTransport(options, ({ body }) => {
      tell({ envelope: typeof body === 'string' ? body : new TextDecoder().decode(body) });

      return Promise.resolve({ statusCode: 200 });
    }),
});
