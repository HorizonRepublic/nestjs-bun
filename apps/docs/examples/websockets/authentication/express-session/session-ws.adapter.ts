import { promisify } from 'node:util';

import { BunWsAdapter } from '@nestjs-bun/platform-ws';
import type { BunGatewayOptions, HandshakeInfo } from '@nestjs-bun/platform-ws';

import { readSession } from './read-session.ts';

const loadSession = promisify(readSession);

export class SessionWsAdapter extends BunWsAdapter {
  override create(port: number, options?: BunGatewayOptions) {
    return super.create(port, {
      ...options,
      verifyClient: async ({ req }: HandshakeInfo) => {
        await Reflect.apply(loadSession, undefined, [req, req.res]);

        return req.session.user !== undefined;
      },
    });
  }
}
