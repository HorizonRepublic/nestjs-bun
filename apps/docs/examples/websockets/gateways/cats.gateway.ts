import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WsException,
} from '@nestjs/websockets';
import type { OnGatewayConnection, WsResponse } from '@nestjs/websockets';

import { from, map } from 'rxjs';
import type { Observable } from 'rxjs';

import type { BunHttpRequest } from '@nestjs-bun/platform';
import type { BunWsClient } from '@nestjs-bun/platform-ws';

import { CatsService } from '../../first-steps/cats.service.ts';

// #region client
interface CatsClient extends BunWsClient {
  readonly data: { ip?: string | undefined };
}
// #endregion

// #region path
@WebSocketGateway({ path: '/cats' })
export class CatsGateway implements OnGatewayConnection {
  // #endregion
  constructor(private readonly cats: CatsService) {}

  handleConnection(client: CatsClient, request: BunHttpRequest) {
    client.data.ip = request.ip;
  }

  @SubscribeMessage('whoami')
  whoami(@ConnectedSocket() client: CatsClient) {
    return { event: 'ip', data: client.data.ip };
  }

  // #region one
  @SubscribeMessage('find')
  findOne(@MessageBody() name: string): WsResponse {
    const breed = this.cats.findBreed(name);

    if (breed === 'unknown') throw new WsException('No such cat');

    return { event: 'cat', data: { name, breed } };
  }
  // #endregion

  // #region many
  @SubscribeMessage('list')
  findAll(): Observable<WsResponse> {
    return from(['Tom', 'Mia']).pipe(
      map((name) => ({ event: 'cat', data: name })),
    );
  }
  // #endregion
}
