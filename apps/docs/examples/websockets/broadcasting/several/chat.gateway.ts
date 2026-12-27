import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WsException,
} from '@nestjs/websockets';
import type { OnGatewayInit } from '@nestjs/websockets';

import type { BunWsClient, BunWsServer } from '@nestjs-bun/platform-ws';

import { isRoom } from '../rooms.ts';
import type { RoomMessage } from '../rooms.ts';
import { ChatRelay } from './chat.relay.ts';

@WebSocketGateway({ path: '/chat' })
export class ChatGateway implements OnGatewayInit {
  // #region relay
  constructor(private readonly relay: ChatRelay) {}

  afterInit(server: BunWsServer) {
    this.relay.messages.subscribe(({ room, text }) => {
      server.publish(room, { event: 'said', data: { room, text } });
    });
  }

  @SubscribeMessage('say')
  async say(
    @ConnectedSocket() client: BunWsClient,
    @MessageBody() message: RoomMessage,
  ) {
    if (!client.isSubscribed(message.room)) {
      throw new WsException('Join the room first');
    }

    await this.relay.send(message);
  }
  // #endregion

  @SubscribeMessage('join')
  join(@ConnectedSocket() client: BunWsClient, @MessageBody() room: string) {
    if (!isRoom(room)) throw new WsException('No such room');

    client.subscribe(room);

    return { event: 'joined', data: room };
  }
}
