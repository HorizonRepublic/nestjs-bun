import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WsException,
} from '@nestjs/websockets';

import { Socket } from 'socket.io';

import { CatsService } from '../../first-steps/cats.service.ts';

@WebSocketGateway()
export class CatsGateway {
  constructor(private readonly cats: CatsService) {}

  @SubscribeMessage('find')
  findOne(@MessageBody() name: string) {
    return { name, breed: this.cats.findBreed(name) };
  }

  @SubscribeMessage('follow')
  async follow(@ConnectedSocket() client: Socket, @MessageBody() name: string) {
    if (this.cats.findBreed(name) === 'unknown') {
      throw new WsException('No such cat');
    }

    await client.join(name);
    client.to(name).emit('follower', name);

    return name;
  }
}
