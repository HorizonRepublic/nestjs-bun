import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  WsException,
} from '@nestjs/websockets';

import type { BunWsClient, BunWsServer } from '@nestjs-bun/platform-ws';

import { isRoom } from './rooms.ts';
import type { RoomMessage } from './rooms.ts';

// #region chat
@WebSocketGateway({ path: '/chat' })
export class ChatGateway {
  @WebSocketServer()
  private readonly server!: BunWsServer;

  @SubscribeMessage('join')
  join(@ConnectedSocket() client: BunWsClient, @MessageBody() room: string) {
    if (!isRoom(room)) throw new WsException('No such room');

    client.subscribe(room);

    return { event: 'joined', data: room };
  }

  @SubscribeMessage('say')
  say(
    @ConnectedSocket() client: BunWsClient,
    @MessageBody() { room, text }: RoomMessage,
  ) {
    if (!client.isSubscribed(room)) throw new WsException('Join the room first');

    this.server.publish(room, { event: 'said', data: { room, text } });
  }
}
// #endregion
