import { ApolloDriver } from '@nestjs/apollo';
import type { ApolloDriverConfig } from '@nestjs/apollo';
import { Module } from '@nestjs/common';
import { GraphQLModule } from '@nestjs/graphql';

import { BunSubscriptionServer } from '@nestjs-bun/platform-ws';

import { CatsResolver } from './cats.resolver.ts';

@Module({
  imports: [
    GraphQLModule.forRoot<ApolloDriverConfig>({
      driver: ApolloDriver,
      autoSchemaFile: true,
      subscriptions: {
        'graphql-ws': { server: new BunSubscriptionServer() },
      },
    }),
  ],
  providers: [CatsResolver],
})
export class AppModule {}
