import { dirname } from 'node:path';

import { Module } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';

import { io } from 'socket.io-client';

import { BunAdapter } from '@nestjs-bun/platform';
import { BunIoAdapter } from '@nestjs-bun/platform-socket.io';
import { BunWsAdapter } from '@nestjs-bun/platform-ws';

import { TestApp } from './testing/test-app.ts';

// The copy Nest itself loads: workspaces installed apart have two, and it knows only its own class
const nest = dirname(Bun.resolveSync('@nestjs/core/package.json', import.meta.dir));

const { WsException }: typeof import('@nestjs/websockets') = await import(
  Bun.resolveSync('@nestjs/websockets', nest)
);

@WebSocketGateway()
class FailingGateway {
  @SubscribeMessage('refuse')
  public refuse(): never {
    throw new WsException('not allowed');
  }

  @SubscribeMessage('break')
  public break(): never {
    throw new TypeError('secret');
  }
}

@Module({ providers: [FailingGateway] })
class FailingModule {}

const known = { status: 'error', message: 'not allowed', cause: { pattern: 'refuse' } };
const unknown = { status: 'error', message: 'Internal server error', cause: { pattern: 'break' } };

describe('Errors of a gateway', () => {
  let app: INestApplication;

  afterEach(async () => {
    await app.close();
  });

  it.each([
    ['refuse', known],
    ['break', unknown],
  ])('reach a client of BunWsAdapter: %s', async (event, data) => {
    // Given
    app = await TestApp.start(FailingModule, new BunAdapter(), (created) => {
      created.useWebSocketAdapter(new BunWsAdapter(created));
    });

    const socket = new WebSocket((await app.getUrl()).replace('http', 'ws'));

    const answer = new Promise((resolve) => {
      socket.addEventListener('message', (message) => {
        resolve(JSON.parse(String(message.data)));
      });
    });

    // When
    socket.addEventListener('open', () => {
      socket.send(JSON.stringify({ event }));
    });

    // Then
    expect(await answer).toEqual({ event: 'exception', data });
    socket.close();
  });

  it.each([
    ['refuse', known],
    ['break', unknown],
  ])('reach a client of BunIoAdapter: %s', async (event, data) => {
    // Given
    app = await TestApp.start(FailingModule, new BunAdapter(), (created) => {
      created.useWebSocketAdapter(new BunIoAdapter(created));
    });

    const socket = io(await app.getUrl(), { forceNew: true, reconnection: false });

    const answer = new Promise((resolve) => {
      socket.once('exception', resolve);
    });

    // When
    socket.emit(event);

    // Then
    expect(await answer).toEqual(data);
    socket.disconnect();
  });
});
