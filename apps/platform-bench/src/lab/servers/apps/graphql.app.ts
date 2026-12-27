import { ApolloDriver } from '@nestjs/apollo';
import type { ApolloDriverConfig } from '@nestjs/apollo';
import { Module } from '@nestjs/common';
import { Args, Field, GraphQLModule, Int, ObjectType, Query, Resolver } from '@nestjs/graphql';

import type { BenchApp } from '../../../ecosystem/types/bench-app.ts';
import { LabContent } from '../../content/lab-content.ts';

const cats = LabContent.buildList();

@ObjectType()
class Cat {
  @Field(() => Int)
  public id!: number;

  @Field(() => String)
  public name!: string;

  @Field(() => String)
  public breed!: string;
}

@Resolver(() => Cat)
class CatResolver {
  @Query(() => [Cat])
  public cats(@Args('first', { type: () => Int }) first: number): Cat[] {
    return cats.slice(0, first);
  }
}

@Module({
  imports: [
    GraphQLModule.forRoot<ApolloDriverConfig>({
      driver: ApolloDriver,
      autoSchemaFile: true,
      playground: false,
    }),
  ],
  providers: [CatResolver],
})
class GraphqlModule {}

export const app: BenchApp = { module: GraphqlModule };
