import { Module } from '@nestjs/common';
import type { INestApplication, WebSocketAdapter } from '@nestjs/common';
import {
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';

import type { BenchApp } from '../../../ecosystem/types/bench-app.ts';
import type { NestPlatform } from '../../types/target.ts';

interface MessageClient {
  send(message: string): void;
}

interface MessageServer {
  readonly clients: Iterable<MessageClient>;
}

@WebSocketGateway()
class MessageGateway {
  @WebSocketServer()
  private readonly server!: MessageServer;

  @SubscribeMessage('echo')
  public echo(@MessageBody() data: unknown): object {
    return { event: 'echo', data };
  }

  /** The loop that Nest's guide shows, the same on every adapter. */
  @SubscribeMessage('broadcast')
  public broadcast(@MessageBody() data: unknown): void {
    const message = JSON.stringify({ event: 'broadcast', data });

    for (const client of this.server.clients) client.send(message);
  }
}

@Module({ providers: [MessageGateway] })
class MessageModule {}

const loadAdapter = async (
  platform: NestPlatform,
): Promise<(app: INestApplication) => WebSocketAdapter> => {
  if (platform === 'bun') {
    const { BunWsAdapter } = await import('@nestjs-bun/platform-ws');

    return (app) => new BunWsAdapter(app);
  }

  const { WsAdapter } = await import('@nestjs/platform-ws');

  return (app) => new WsAdapter(app);
};

/** A gateway for plain WebSocket clients. */
export const createApp = async (platform: NestPlatform): Promise<BenchApp> => {
  const createAdapter = await loadAdapter(platform);

  return {
    module: MessageModule,
    configure: (app): void => {
      app.useWebSocketAdapter(createAdapter(app));
    },
  };
};
