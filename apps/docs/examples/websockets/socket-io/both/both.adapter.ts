import type { INestApplicationContext } from '@nestjs/common';
import { AbstractWsAdapter } from '@nestjs/websockets';
import type { MessageMappingProperties } from '@nestjs/websockets';

import type { Observable } from 'rxjs';
import type { Socket } from 'socket.io';

import { BunIoAdapter } from '@nestjs-bun/platform-socket.io';
import type { IoServer } from '@nestjs-bun/platform-socket.io';
import { BunWsAdapter, BunWsClient, BunWsServer } from '@nestjs-bun/platform-ws';
import type { BunGatewayOptions } from '@nestjs-bun/platform-ws';

type GatewayOptions = BunGatewayOptions &
  NonNullable<Parameters<BunIoAdapter['create']>[1]>;

export class BothAdapter extends AbstractWsAdapter {
  private readonly ws: BunWsAdapter;
  private readonly io: BunIoAdapter;

  constructor(app: INestApplicationContext) {
    super(app);
    this.ws = new BunWsAdapter(app);
    this.io = new BunIoAdapter(app);
  }

  // A gateway with a "path" speaks plain WebSocket, all others Socket.IO
  create(port: number, options: GatewayOptions) {
    return options.path === undefined
      ? this.io.create(port, options)
      : this.ws.create(port, options);
  }

  override bindClientDisconnect(
    client: BunWsClient | Socket,
    callback: () => void,
  ) {
    if (client instanceof BunWsClient) {
      this.ws.bindClientDisconnect(client, callback);
    } else this.io.bindClientDisconnect(client, callback);
  }

  bindMessageHandlers(
    client: BunWsClient | Socket,
    handlers: MessageMappingProperties[],
    transform: (data: unknown) => Observable<unknown>,
  ) {
    if (client instanceof BunWsClient) {
      this.ws.bindMessageHandlers(client, handlers, transform);
    } else this.io.bindMessageHandlers(client, handlers, transform);
  }

  override async close(server: BunWsServer | IoServer) {
    if (server instanceof BunWsServer) await this.ws.close(server);
    else await this.io.close(server);
  }

  override async dispose() {
    await Promise.all([this.ws.dispose(), this.io.dispose()]);
  }
}
