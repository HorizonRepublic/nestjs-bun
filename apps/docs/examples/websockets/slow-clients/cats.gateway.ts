/* oxlint-disable eslint/no-await-in-loop -- one part after the other */
import {
  ConnectedSocket,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';

import type { BunWsClient } from '@nestjs-bun/platform-ws';

import { readHistory } from './history.ts';

// #region steps
const sendAndWait = (client: BunWsClient, text: string): Promise<boolean> =>
  new Promise((resolve) => {
    client.send(text, (error) => {
      resolve(error === undefined);
    });
  });

@WebSocketGateway({ path: '/cats' })
export class CatsGateway {
  @SubscribeMessage('history')
  async sendHistory(@ConnectedSocket() client: BunWsClient) {
    for (const part of readHistory(100)) {
      if (!(await sendAndWait(client, part))) return;
    }
  }
}
// #endregion
