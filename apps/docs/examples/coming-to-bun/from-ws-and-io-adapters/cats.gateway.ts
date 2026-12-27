import type { WsResponse } from '@nestjs/websockets';
import {
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';

@WebSocketGateway({ path: '/cats' })
export class CatsGateway {
  @SubscribeMessage('feed')
  public feed(@MessageBody() name: string): WsResponse<string> {
    return { event: 'fed', data: name };
  }
}
