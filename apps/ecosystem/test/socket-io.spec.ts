import { Module } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import type { AbstractHttpAdapter } from '@nestjs/core';
import { NodeAdapter } from '@nestjs/platform-node';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { ConnectedSocket, SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';
import type { OnGatewayInit } from '@nestjs/websockets';

import passport from 'passport';
import { io } from 'socket.io-client';

import { BunAdapter } from '@nestjs-bun/platform';
import { BunIoAdapter } from '@nestjs-bun/platform-socket.io';

import { TestApp } from './testing/test-app.ts';

interface User {
  readonly name: string;
}

interface UserRequest {
  user?: User;
  session?: object;
  readonly headers: Readonly<Record<string, string | undefined>>;
}

type Next = (error?: unknown) => void;

interface Engine {
  use(handler: (request: UserRequest, response: unknown, next: Next) => void): void;
}

const users: ReadonlyMap<string, User> = new Map([['7', { name: 'Ann' }]]);

passport.deserializeUser((id: string, done) => {
  done(null, users.get(id) ?? false);
});

// What express-session leaves on a request, without a store
const addSession = (request: UserRequest, _response: unknown, next: Next): void => {
  const id = /sid=(\w+)/.exec(request.headers['cookie'] ?? '')?.[1];

  request.session = {
    ...(id === undefined ? {} : { passport: { user: id } }),
    regenerate: (callback: Next): void => {
      callback();
    },
    save: (callback: Next): void => {
      callback();
    },
  };

  next();
};

@WebSocketGateway({ cookie: { name: 'node' } })
class UserGateway implements OnGatewayInit {
  public afterInit({ engine }: { engine: Engine }): void {
    engine.use(addSession);
    engine.use(passport.initialize());
    engine.use(passport.session());
  }

  @SubscribeMessage('who')
  public who(@ConnectedSocket() { request }: { request: UserRequest }): string {
    return request.user?.name ?? 'nobody';
  }
}

@Module({ providers: [UserGateway] })
class UserModule {}

const platforms: readonly [
  string,
  () => AbstractHttpAdapter,
  (app: INestApplication) => IoAdapter,
][] = [
  [
    'BunIoAdapter',
    (): AbstractHttpAdapter => new BunAdapter(),
    (app): IoAdapter => new BunIoAdapter(app),
  ],
  [
    'IoAdapter',
    (): AbstractHttpAdapter => new NodeAdapter(),
    (app): IoAdapter => new IoAdapter(app),
  ],
];

describe.each(platforms)(
  'Passport for Socket.IO on %s',
  (_name, createAdapter, createIoAdapter) => {
    let app: INestApplication;
    let origin: string;

    beforeAll(async () => {
      app = await TestApp.start(UserModule, createAdapter(), (created) => {
        created.useWebSocketAdapter(createIoAdapter(created));
      });

      origin = await app.getUrl();
    });

    afterAll(async () => {
      await app.close();
    });

    it.each([
      ['websocket', 'sid=7', 'Ann'],
      ['websocket', 'sid=8', 'nobody'],
      ['polling', 'sid=7', 'Ann'],
      ['polling', '', 'nobody'],
    ])('knows the user of a session on %s with "%s"', async (transport, cookie, name) => {
      // Given
      const socket = io(origin, {
        forceNew: true,
        reconnection: false,
        transports: [transport],
        extraHeaders: { cookie },
      });

      // When
      const answer: unknown = await socket.emitWithAck('who');

      socket.disconnect();

      // Then
      expect(answer).toBe(name);
    });

    it('names a client that polls for its load balancer', async () => {
      // When
      const { headers } = await fetch(`${origin}/socket.io/?EIO=4&transport=polling`);

      // Then
      expect(headers.get('set-cookie')).toMatch(/^node=[^;]+; Path=\/; HttpOnly; SameSite=Lax$/);
    });
  },
);
