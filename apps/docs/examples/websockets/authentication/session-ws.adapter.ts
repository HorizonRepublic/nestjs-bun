import type { INestApplicationContext } from '@nestjs/common';

import type { BunHttpRequest } from '@nestjs-bun/platform';
import { BunWsAdapter } from '@nestjs-bun/platform-ws';
import type {
  BunGatewayOptions,
  BunWsAdapterOptions,
} from '@nestjs-bun/platform-ws';

import { SessionsService } from './sessions.service.ts';
import type { User } from './sessions.service.ts';

export interface UserRequest extends BunHttpRequest {
  user?: User;
}

export class SessionWsAdapter extends BunWsAdapter {
  private readonly sessions: SessionsService;

  constructor(app: INestApplicationContext, options?: BunWsAdapterOptions) {
    super(app, options);
    this.sessions = app.get(SessionsService);
  }

  override create(port: number, options?: BunGatewayOptions) {
    return super.create(port, {
      ...options,
      verifyClient: async ({ req }: { req: UserRequest }) => {
        const user = await this.sessions.findUser(req.headers['cookie']);

        if (user === undefined) return false;

        req.user = user;

        return true;
      },
    });
  }
}
