import { Args, Mutation, Query, Resolver, Subscription } from '@nestjs/graphql';

import { PubSub } from 'graphql-subscriptions';

const events = new PubSub();

@Resolver()
export class CatsResolver {
  private readonly names = ['Tom', 'Mia'];

  @Query(() => [String])
  cats() {
    return this.names;
  }

  @Mutation(() => String)
  async addCat(@Args('name') name: string) {
    this.names.push(name);
    await events.publish('catAdded', { catAdded: name });

    return name;
  }

  @Subscription(() => String)
  catAdded() {
    return events.asyncIterableIterator('catAdded');
  }
}
