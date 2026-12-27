import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  WsException,
} from '@nestjs/websockets';
import type { WsResponse } from '@nestjs/websockets';

import type { BunWsClient, BunWsServer } from '@nestjs-bun/platform-ws';

@WebSocketGateway({ path: '/cats', maxPayload: 16_384 })
export class CatsGateway {
  private readonly cats = new Set(['Tom', 'Mia']);

  @WebSocketServer()
  private readonly server!: BunWsServer;

  @SubscribeMessage('follow')
  public follow(
    @ConnectedSocket() client: BunWsClient,
    @MessageBody() name: string,
  ): WsResponse<string> {
    if (!this.cats.has(name)) throw new WsException('No such cat');

    client.subscribe(name);

    return { event: 'following', data: name };
  }

  @SubscribeMessage('feed')
  public feed(@MessageBody() name: string): void {
    if (!this.cats.has(name)) throw new WsException('No such cat');

    this.server.publish(name, { event: 'meow', data: name });
  }
}
