import { setInterval } from 'node:timers/promises';

import { ApolloDriver } from '@nestjs/apollo';
import type { ApolloDriverConfig } from '@nestjs/apollo';
import { Module } from '@nestjs/common';
import type { INestApplication, Type } from '@nestjs/common';
import type { AbstractHttpAdapter } from '@nestjs/core';
import { GraphQLModule, Query, Resolver, Subscription } from '@nestjs/graphql';
import type { GraphQLWsSubscriptionsConfig } from '@nestjs/graphql';
import { NodeAdapter } from '@nestjs/platform-node';
import { WsAdapter } from '@nestjs/platform-ws';
import { MessageBody, SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';

import { createClient } from 'graphql-ws';

import { BunAdapter } from '@nestjs-bun/platform';
import { BunSubscriptionServer, BunWsAdapter } from '@nestjs-bun/platform-ws';

import { TestApp } from './testing/test-app.ts';

let ended = Promise.withResolvers<void>();

@Resolver()
class CountResolver {
  @Query(() => String)
  public name(): string {
    return 'count';
  }

  @Subscription(() => Number)
  public async *count(): AsyncGenerator<{ count: number }> {
    yield* [{ count: 1 }, { count: 2 }, { count: 3 }];
  }

  @Subscription(() => Number)
  public async *tick(): AsyncGenerator<{ tick: number }> {
    try {
      for await (const tick of setInterval(1, 0)) yield { tick };
    } finally {
      ended.resolve();
    }
  }
}

@WebSocketGateway({ path: '/chat' })
class ChatGateway {
  @SubscribeMessage('echo')
  public echo(@MessageBody() data: unknown): object {
    return { event: 'echo', data };
  }
}

const createModule = (server: Pick<GraphQLWsSubscriptionsConfig, 'server'>): Type => {
  @Module({
    imports: [
      GraphQLModule.forRoot<ApolloDriverConfig>({
        driver: ApolloDriver,
        autoSchemaFile: true,
        subscriptions: {
          'graphql-ws': {
            ...server,
            onConnect: ({ connectionParams }) => connectionParams?.['token'] !== 'wrong',
          },
        },
      }),
    ],
    providers: [CountResolver, ChatGateway],
  })
  class CountModule {}

  return CountModule;
};

const platforms: readonly [
  string,
  () => AbstractHttpAdapter,
  () => Pick<GraphQLWsSubscriptionsConfig, 'server'>,
  (app: INestApplication) => BunWsAdapter | WsAdapter,
][] = [
  [
    'BunAdapter',
    (): AbstractHttpAdapter => new BunAdapter({ platformType: 'node' }),
    (): Pick<GraphQLWsSubscriptionsConfig, 'server'> => ({ server: new BunSubscriptionServer() }),
    (app): BunWsAdapter => new BunWsAdapter(app),
  ],
  [
    'NodeAdapter',
    (): AbstractHttpAdapter => new NodeAdapter(),
    (): Pick<GraphQLWsSubscriptionsConfig, 'server'> => ({}),
    (app): WsAdapter => new WsAdapter(app),
  ],
];

describe.each(platforms)(
  'GraphQL subscriptions on %s',
  (_name, createAdapter, createServer, createWsAdapter) => {
    let app: INestApplication;
    let origin: string;

    beforeEach(async () => {
      ended = Promise.withResolvers<void>();

      app = await TestApp.start(createModule(createServer()), createAdapter(), (created) => {
        created.useWebSocketAdapter(createWsAdapter(created));
      });

      origin = (await app.getUrl()).replace('http', 'ws');
    });

    afterEach(async () => {
      await app.close();
    });

    it('send every value, then complete', async () => {
      // Given
      const client = createClient({ url: `${origin}/graphql`, retryAttempts: 0 });
      const values: unknown[] = [];

      // When
      for await (const { data } of client.iterate({ query: 'subscription { count }' })) {
        values.push(data);
      }

      await client.dispose();

      // Then
      expect(values).toEqual([{ count: 1 }, { count: 2 }, { count: 3 }]);
    });

    it('refuse a client that onConnect does not let in', async () => {
      // Given
      const client = createClient({
        url: `${origin}/graphql`,
        retryAttempts: 0,
        connectionParams: { token: 'wrong' },
      });

      // When
      const values = client.iterate({ query: 'subscription { count }' });

      // Then
      await expect(values.next()).rejects.toMatchObject({ code: 4403 });
    });

    it('end their source when the client leaves', async () => {
      // Given
      const client = createClient({ url: `${origin}/graphql`, retryAttempts: 0 });
      const values = client.iterate({ query: 'subscription { tick }' });

      await values.next();

      // When
      client.terminate();

      // Then
      await expect(ended.promise).resolves.toBeUndefined();
    });

    it('leave the gateways of the application alone', async () => {
      // Given
      const { promise, resolve, reject } = Promise.withResolvers<unknown>();
      const socket = new WebSocket(`${origin}/chat`);

      socket.addEventListener('error', reject);

      socket.addEventListener('message', ({ data }) => {
        resolve(data);
      });

      // When
      socket.addEventListener('open', () => {
        socket.send('{"event":"echo","data":7}');
      });

      // Then
      expect(await promise).toBe('{"event":"echo","data":7}');
      socket.close();
    });

    it('are closed with the application', async () => {
      // Given
      const socket = new WebSocket(`${origin}/graphql`, 'graphql-transport-ws');
      const { promise, resolve } = Promise.withResolvers<unknown>();

      await new Promise((onOpen) => {
        socket.addEventListener('open', onOpen);
      });

      socket.addEventListener('close', ({ code, reason }) => {
        resolve({ code, reason });
      });

      // When
      await app.close();

      // Then
      expect(await promise).toEqual({ code: 1001, reason: 'Going away' });
    });
  },
);
