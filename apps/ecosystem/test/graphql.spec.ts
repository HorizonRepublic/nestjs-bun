import { ApolloDriver } from '@nestjs/apollo';
import type { ApolloDriverConfig } from '@nestjs/apollo';
import { HttpStatus, Module } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { Args, Context, GraphQLModule, Mutation, Query, Resolver } from '@nestjs/graphql';

import { TestApp } from './testing/test-app.ts';

@Resolver()
class GreetingResolver {
  @Query(() => String)
  public greet(
    @Args('name') name: string,
    @Context() { req }: { req: { headers: Record<string, string> } },
  ): string {
    return `${req.headers['x-greeting']} ${name}`;
  }

  @Mutation(() => String)
  public shout(@Args('text') text: string): string {
    return text.toUpperCase();
  }
}

@Module({
  imports: [
    GraphQLModule.forRoot<ApolloDriverConfig>({ driver: ApolloDriver, autoSchemaFile: true }),
  ],
  providers: [GreetingResolver],
})
class GreetingModule {}

describe.each(TestApp.namedAdapters)('GraphQL with Apollo on %s', (_name, createAdapter) => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await TestApp.start(GreetingModule, createAdapter());
  });

  afterAll(async () => {
    await app.close();
  });

  it('answers a query, whose resolver sees the request', async () => {
    // When
    const response = await TestApp.post(
      app,
      '/graphql',
      { query: '{ greet(name: "Ann") }' },
      { 'x-greeting': 'Hi' },
    );

    // Then
    expect(await response.json()).toEqual({ data: { greet: 'Hi Ann' } });
  });

  it('runs a mutation', async () => {
    // When
    const response = await TestApp.post(app, '/graphql', {
      query: 'mutation { shout(text: "a") }',
    });

    // Then
    expect(await response.json()).toEqual({ data: { shout: 'A' } });
  });

  it('refuses a field it does not have', async () => {
    // When
    const response = await TestApp.post(app, '/graphql', { query: '{ none }' });

    // Then
    expect(response.status).toBe(HttpStatus.BAD_REQUEST);
    expect(await response.text()).toContain('Cannot query field');
  });

  it('refuses a query that another site could send without a preflight', async () => {
    // Given
    const query = encodeURIComponent('{ greet(name: "Ann") }');

    // When
    const response = await fetch(`${await app.getUrl()}/graphql?query=${query}`);

    // Then
    expect(response.status).toBe(HttpStatus.BAD_REQUEST);
  });
});
