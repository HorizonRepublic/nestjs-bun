/* oxlint-disable eslint/no-await-in-loop -- one part after the other */
import {
  ConnectedSocket,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';

import { Socket } from 'socket.io';

import { readHistory } from './history.ts';

@WebSocketGateway()
export class CatsIoGateway {
  // #region steps
  @SubscribeMessage('history')
  async sendHistory(@ConnectedSocket() client: Socket) {
    for (const part of readHistory(100)) {
      await client.timeout(20_000).emitWithAck('part', part);
    }
  }
  // #endregion

  // #region volatile
  tellPosition(client: Socket, position: number) {
    client.volatile.emit('position', position);
  }
  // #endregion
}
