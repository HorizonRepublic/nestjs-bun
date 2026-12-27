import {
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';

import type { HandshakeInfo } from '@nestjs-bun/platform-ws';

import { findUser } from './find-user.ts';

@WebSocketGateway({
  path: '/cats',
  verifyClient: async ({ req }: HandshakeInfo) => {
    const user = await findUser(req.headers['cookie']);

    return user !== undefined;
  },
})
export class CatsGateway {
  @SubscribeMessage('pet')
  pet(@MessageBody() name: string) {
    return { event: 'purr', data: name };
  }
}
