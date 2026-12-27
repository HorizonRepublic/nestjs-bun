import {
  ConnectedSocket,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import type { OnGatewayInit } from '@nestjs/websockets';

import type { Session } from 'express-session';
import { Server } from 'socket.io';

import { readSession } from './session.ts';

export interface UserSession extends Session {
  user?: string;
}

@WebSocketGateway()
export class UsersGateway implements OnGatewayInit {
  afterInit(server: Server) {
    server.engine.use(readSession);
  }

  @SubscribeMessage('whoami')
  whoami(@ConnectedSocket() { request }: { request: { session: UserSession } }) {
    return request.session.user ?? 'nobody';
  }
}
