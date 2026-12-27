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

interface RoomServer {
  emit(event: string, data: unknown): void;
}

@WebSocketGateway()
class RoomGateway {
  @WebSocketServer()
  private readonly server!: RoomServer;

  @SubscribeMessage('echo')
  public echo(@MessageBody() data: unknown): object {
    return { event: 'echo', data };
  }

  @SubscribeMessage('broadcast')
  public broadcast(@MessageBody() data: unknown): void {
    this.server.emit('broadcast', data);
  }
}

@Module({ providers: [RoomGateway] })
class RoomModule {}

const loadAdapter = async (
  platform: NestPlatform,
): Promise<(app: INestApplication) => WebSocketAdapter> => {
  if (platform === 'bun') {
    const { BunIoAdapter } = await import('@nestjs-bun/platform-socket.io');

    return (app) => new BunIoAdapter(app);
  }

  const { IoAdapter } = await import('@nestjs/platform-socket.io');

  return (app) => new IoAdapter(app);
};

/** A gateway for clients of Socket.IO. */
export const createApp = async (platform: NestPlatform): Promise<BenchApp> => {
  const createAdapter = await loadAdapter(platform);

  return {
    module: RoomModule,
    configure: (app): void => {
      app.useWebSocketAdapter(createAdapter(app));
    },
  };
};
