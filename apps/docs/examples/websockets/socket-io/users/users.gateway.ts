/* oxlint-disable typescript/no-misused-promises -- it catches every error itself */
import { Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import type { OnGatewayInit } from '@nestjs/websockets';

import { Server, Socket } from 'socket.io';

import { SessionsService } from '../../authentication/sessions.service.ts';

// #region cors
@WebSocketGateway({
  cors: { origin: 'https://app.example.com', credentials: true },
})
// #endregion
// #region use
export class UsersGateway implements OnGatewayInit {
  private readonly logger = new Logger(UsersGateway.name);

  constructor(private readonly sessions: SessionsService) {}

  afterInit(server: Server) {
    server.use(async ({ handshake, data }, next) => {
      try {
        data.user = await this.sessions.findUser(handshake.headers.cookie);
      } catch (error) {
        this.logger.error(error);
      }

      next(data.user === undefined ? new Error('Sign in first') : undefined);
    });
  }

  @SubscribeMessage('whoami')
  whoami(@ConnectedSocket() client: Socket) {
    return client.data.user;
  }
}
// #endregion
