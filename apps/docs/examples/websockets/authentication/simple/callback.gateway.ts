import { WebSocketGateway } from '@nestjs/websockets';

import type { HandshakeInfo, VerifyCallback } from '@nestjs-bun/platform-ws';

import { findUser } from './find-user.ts';

@WebSocketGateway({
  path: '/callback',
  // #region callback
  verifyClient: async ({ req }: HandshakeInfo, callback: VerifyCallback) => {
    const user = await findUser(req.headers['cookie']);

    callback(user !== undefined, 401, 'Sign in first');
  },
  // #endregion
})
export class CallbackGateway {}
