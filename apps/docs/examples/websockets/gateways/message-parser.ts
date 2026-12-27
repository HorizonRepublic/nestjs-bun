import type { INestApplication } from '@nestjs/common';

import { BunWsAdapter } from '@nestjs-bun/platform-ws';
import type { WsMessageParser } from '@nestjs-bun/platform-ws';

// #region parser
const readCommand: WsMessageParser = (message) => {
  const [event = '', data] = String(message).split(' ');

  return { event, data };
};
// #endregion

export const useCommands = (app: INestApplication) => {
  // #region adapter
  app.useWebSocketAdapter(new BunWsAdapter(app, { messageParser: readCommand }));
  // #endregion
};
