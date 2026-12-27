import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import type { OnGatewayConnection } from '@nestjs/websockets';

import { BunAdapter } from '@nestjs-bun/platform';
import { BunWsAdapter } from '@nestjs-bun/platform-ws';
import type { BunWsClient, BunWsServer } from '@nestjs-bun/platform-ws';

import { RunningApp } from '../../support/running-app.ts';
import { RunningExample } from '../../support/running-example.ts';
import { useNestCopy } from '../support/nest-copy.ts';
import { WsClient } from '../support/ws-client.ts';

await useNestCopy();

const { AppModule } = await import('./app.module.ts');

// CI has one; without it only that test is left out
const { REDIS_URL = '' } = process.env;

const news = {
  event: 'said',
  data: { room: 'kittens', text: 'Tom is asleep' },
};

describe('WebSockets / Broadcasting', () => {
  it('reaches those who have joined the room', async () => {
    const nest = await NestFactory.create(AppModule, new BunAdapter(), {
      logger: false,
    });

    nest.useWebSocketAdapter(new BunWsAdapter(nest));

    await using app = await RunningApp.start(nest);
    await using ann = await WsClient.connect(`${app.url}/chat`);
    await using bob = await WsClient.connect(`${app.url}/chat`);
    await using eve = await WsClient.connect(`${app.url}/chat`);

    const joined = { event: 'joined', data: 'kittens' };

    expect(await ann.ask('join', 'kittens')).toEqual(joined);
    expect(await bob.ask('join', 'kittens')).toEqual(joined);
    expect(await eve.ask('join', 'dogs')).toMatchObject({
      data: { message: 'No such room' },
    });

    ann.send('say', news.data);

    expect(await ann.next()).toEqual(news);
    expect(await bob.next()).toEqual(news);

    // Whoever has got something in between would tell so here
    expect(await eve.ask('say', news.data)).toMatchObject({
      data: { message: 'Join the room first' },
    });
  });

  it('reaches everyone, or all others in a topic', async () => {
    @WebSocketGateway()
    class CatsGateway implements OnGatewayConnection {
      @WebSocketServer()
      public readonly server!: BunWsServer;
      public readonly clients: BunWsClient[] = [];

      public handleConnection(client: BunWsClient): void {
        client.subscribe('cats');
        this.clients.push(client);
      }
    }

    @Module({ providers: [CatsGateway] })
    class CatsModule {}

    const nest = await NestFactory.create(CatsModule, new BunAdapter(), {
      logger: false,
    });

    nest.useWebSocketAdapter(new BunWsAdapter(nest));

    await using app = await RunningApp.start(nest);
    await using ann = await WsClient.connect(app.url);
    await using bob = await WsClient.connect(app.url);
    const { server, clients } = nest.get(CatsGateway);

    clients[0]?.publish('cats', { event: 'arrived', data: 'Leo' });
    server.broadcast({ event: 'arrived', data: 'Mia' });

    expect(await bob.next()).toEqual({ event: 'arrived', data: 'Leo' });
    expect(await bob.next()).toEqual({ event: 'arrived', data: 'Mia' });
    expect(await ann.next()).toEqual({ event: 'arrived', data: 'Mia' });

    clients[0]?.unsubscribe('cats');
    clients[0]?.publish('cats', { event: 'arrived', data: 'Tom' });

    expect(await bob.next()).toEqual({ event: 'arrived', data: 'Tom' });
  });

  describe.skipIf(REDIS_URL === '')('with Redis', () => {
    it('reaches the clients of another process', async () => {
      const main = 'websockets/broadcasting/several/main.ts';

      await using one = await RunningExample.start(main);
      await using other = await RunningExample.start(main);
      await using ann = await WsClient.connect(`${one.url}/chat`);
      await using bob = await WsClient.connect(`${other.url}/chat`);

      await Promise.all([ann.ask('join', 'kittens'), bob.ask('join', 'kittens')]);
      ann.send('say', news.data);

      expect(await ann.next()).toEqual(news);
      expect(await bob.next()).toEqual(news);
    });
  });
});
