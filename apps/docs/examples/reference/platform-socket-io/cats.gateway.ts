import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  WsException,
} from '@nestjs/websockets';

import type { IoClient, IoServer } from '@nestjs-bun/platform-socket.io';

@WebSocketGateway({ cors: { origin: 'https://cats.example.com' } })
export class CatsGateway {
  private readonly cats = new Set(['Tom', 'Mia']);

  @WebSocketServer()
  private readonly server!: IoServer;

  @SubscribeMessage('follow')
  public async follow(
    @ConnectedSocket() client: IoClient,
    @MessageBody() name: string,
  ): Promise<string> {
    if (!this.cats.has(name)) throw new WsException('No such cat');

    await client.join(name);

    return `You follow ${name}`;
  }

  @SubscribeMessage('feed')
  public feed(@MessageBody() name: string): void {
    if (!this.cats.has(name)) throw new WsException('No such cat');

    this.server.to(name).emit('meow', name);
  }
}
