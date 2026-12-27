import {
  ConnectedSocket,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import type { OnGatewayConnection } from '@nestjs/websockets';

import type { BunHttpRequest } from '@nestjs-bun/platform';
import type { BunWsClient } from '@nestjs-bun/platform-ws';

@WebSocketGateway({ path: '/cats' })
export class CatsGateway implements OnGatewayConnection {
  // #region connection
  handleConnection(client: BunWsClient, { session }: BunHttpRequest) {
    client.data['user'] = session.user;
  }
  // #endregion

  @SubscribeMessage('whoami')
  whoami(@ConnectedSocket() client: BunWsClient) {
    return { event: 'user', data: client.data['user'] };
  }
}
