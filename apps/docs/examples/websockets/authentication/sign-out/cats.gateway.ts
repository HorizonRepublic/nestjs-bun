import { WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import type { OnGatewayConnection } from '@nestjs/websockets';

import type { BunWsClient, BunWsServer } from '@nestjs-bun/platform-ws';

import type { UserRequest } from '../session-ws.adapter.ts';

// #region sign-out
@WebSocketGateway({ path: '/cats' })
export class CatsGateway implements OnGatewayConnection {
  @WebSocketServer()
  private readonly server!: BunWsServer;

  handleConnection(client: BunWsClient, request: UserRequest) {
    client.data['user'] = request.user?.name;
  }

  signOut(user: string) {
    for (const client of this.server.clients) {
      if (client.data['user'] === user) client.close(4001, 'Signed out');
    }
  }
}
// #endregion
