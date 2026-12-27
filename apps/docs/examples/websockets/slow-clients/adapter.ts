import type { INestApplication } from '@nestjs/common';

import { BunIoAdapter } from '@nestjs-bun/platform-socket.io';
import { BunWsAdapter } from '@nestjs-bun/platform-ws';

export const useLimits = (app: INestApplication) => {
  // #region limits
  app.useWebSocketAdapter(
    new BunWsAdapter(app, {
      maxSendBufferSize: 16 * 1024 * 1024,
      stalledBufferSize: 1024 * 1024,
      stalledTimeout: 10_000,
    }),
  );
  // #endregion
};

export const useGracefulShutdown = (app: INestApplication) => {
  // #region graceful
  app.useWebSocketAdapter(
    new BunWsAdapter(app, {
      gracefulShutdown: true,
      gracePeriod: 20_000,
    }),
  );
  // #endregion
};

export const useSocketIoLimits = (app: INestApplication) => {
  // #region socket-io
  app.useWebSocketAdapter(new BunIoAdapter(app, { stalledTimeout: 60_000 }));
  // #endregion
};
