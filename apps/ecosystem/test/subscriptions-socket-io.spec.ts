import { ApolloDriver } from '@nestjs/apollo';
import type { ApolloDriverConfig } from '@nestjs/apollo';
import { Module } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { GraphQLModule, Query, Resolver, Subscription } from '@nestjs/graphql';
import { MessageBody, SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';

import { createClient } from 'graphql-ws';
import { io } from 'socket.io-client';

import { BunAdapter } from '@nestjs-bun/platform';
import { BunIoAdapter } from '@nestjs-bun/platform-socket.io';
import { BunSubscriptionServer } from '@nestjs-bun/platform-ws';

import { TestApp } from './testing/test-app.ts';

@Resolver()
class CountResolver {
  @Query(() => String)
  public name(): string {
    return 'count';
  }

  @Subscription(() => Number)
  public async *count(): AsyncGenerator<{ count: number }> {
    yield* [{ count: 1 }, { count: 2 }];
  }
}

// Less than a message of GraphQL may have
@WebSocketGateway({ maxHttpBufferSize: 100 })
class ChatGateway {
  @SubscribeMessage('echo')
  public echo(@MessageBody() data: unknown): unknown {
    return data;
  }
}

@Module({
  imports: [
    GraphQLModule.forRoot<ApolloDriverConfig>({
      driver: ApolloDriver,
      autoSchemaFile: true,
      subscriptions: { 'graphql-ws': { server: new BunSubscriptionServer() } },
    }),
  ],
  providers: [CountResolver, ChatGateway],
})
class ChatModule {}

describe('GraphQL subscriptions next to Socket.IO', () => {
  let app: INestApplication;
  let origin: string;

  beforeAll(async () => {
    app = await TestApp.start(ChatModule, new BunAdapter({ platformType: 'node' }), (created) => {
      created.useWebSocketAdapter(new BunIoAdapter(created));
      BunSubscriptionServer.attach(created, { allowedOrigins: ['https://app.example.com'] });
    });

    origin = await app.getUrl();
  });

  afterAll(async () => {
    await app.close();
  });

  const count = async (query = 'subscription { count }'): Promise<unknown[]> => {
    const client = createClient({
      url: `${origin.replace('http', 'ws')}/graphql`,
      retryAttempts: 0,
    });

    const values: unknown[] = [];

    for await (const { data } of client.iterate({ query })) values.push(data);

    await client.dispose();

    return values;
  };

  it.each([['websocket'], ['polling']])('share a port with a client on %s', async (transport) => {
    // Given
    const socket = io(origin, { forceNew: true, reconnection: false, transports: [transport] });

    // When
    const [echo, values] = await Promise.all([socket.emitWithAck('echo', 'hi'), count()]);

    socket.disconnect();

    // Then
    expect(echo).toBe('hi');
    expect(values).toEqual([{ count: 1 }, { count: 2 }]);
  });

  it('keep the limit of each: a larger message closes Socket.IO alone', async () => {
    // Given
    const socket = io(origin, { forceNew: true, reconnection: false, transports: ['websocket'] });
    const { promise, resolve } = Promise.withResolvers<string>();

    socket.on('disconnect', resolve);

    // When
    socket.emit('echo', 'x'.repeat(200));

    const values = await count(`subscription ${'N'.repeat(200)} { count }`);

    // Then
    expect(await promise).toBe('transport close');
    expect(values).toHaveLength(2);
  });

  it.each([
    ['https://app.example.com', 101],
    ['https://evil.test', 403],
  ])('answer a page of %s with %i', async (page, status) => {
    // When
    const response = await fetch(`${origin}/graphql`, {
      headers: {
        origin: page,
        connection: 'Upgrade',
        upgrade: 'websocket',
        'sec-websocket-version': '13',
        'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
      },
    });

    // Then
    expect(response.status).toBe(status);
  });
});
