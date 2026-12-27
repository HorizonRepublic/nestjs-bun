import {
  ConnectedSocket,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import type { OnGatewayConnection } from '@nestjs/websockets';

import type { BunWsClient } from '@nestjs-bun/platform-ws';

import type { UserRequest } from './session-ws.adapter.ts';

@WebSocketGateway({ path: '/cats' })
export class CatsGateway implements OnGatewayConnection {
  handleConnection(client: BunWsClient, request: UserRequest) {
    client.data['user'] = request.user?.name;
  }

  @SubscribeMessage('whoami')
  whoami(@ConnectedSocket() client: BunWsClient) {
    return { event: 'user', data: client.data['user'] };
  }
}
