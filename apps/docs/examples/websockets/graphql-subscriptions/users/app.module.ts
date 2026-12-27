import { ApolloDriver } from '@nestjs/apollo';
import type { ApolloDriverConfig } from '@nestjs/apollo';
import { Module } from '@nestjs/common';
import { GraphQLModule } from '@nestjs/graphql';

import { BunSubscriptionServer } from '@nestjs-bun/platform-ws';

import { SessionsService } from '../../authentication/sessions.service.ts';
import { CatsResolver } from '../cats.resolver.ts';

@Module({ providers: [SessionsService], exports: [SessionsService] })
class SessionsModule {}

// #region provider
@Module({
  imports: [
    GraphQLModule.forRootAsync<ApolloDriverConfig>({
      driver: ApolloDriver,
      imports: [SessionsModule],
      inject: [SessionsService],
      useFactory: (sessions: SessionsService) => ({
        autoSchemaFile: true,
        subscriptions: {
          'graphql-ws': {
            server: new BunSubscriptionServer({
              verifyClient: async ({ req }) =>
                (await sessions.findUser(req.headers['cookie'])) !== undefined,
            }),
          },
        },
      }),
    }),
  ],
  providers: [CatsResolver],
})
export class AppModule {}
// #endregion
