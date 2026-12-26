import { Module } from '@nestjs/common';
import type { INestApplication, Type } from '@nestjs/common';
import {
  Args,
  Context,
  GraphQLModule,
  Mutation,
  Query,
  Resolver,
  Subscription,
} from '@nestjs/graphql';
import type { AbstractGraphQLDriver } from '@nestjs/graphql';

import { Crowd } from './testing/crowd.ts';
import { TestApp } from './testing/test-app.ts';

interface YogaPackage {
  readonly YogaDriver: Type<AbstractGraphQLDriver>;
}

interface YogaContext {
  readonly req: { readonly headers: Record<string, string> };
  readonly res: { setHeader(name: string, value: string): unknown };
}

// Its own types load those of the browser, which clash with the types of Bun
const { YogaDriver }: YogaPackage = await import(import.meta.resolve('@graphql-yoga/nestjs'));

const userHeader = 'x-user';
const crowd = new Crowd();

// Sends the second value only when the test has read the first
let next = Promise.withResolvers<void>();

@Resolver()
class UserResolver {
  @Query(() => String)
  public async whoAmI(@Context() { req }: YogaContext): Promise<string> {
    await crowd.gather();

    return req.headers[userHeader] ?? 'nobody';
  }

  @Query(() => String)
  public break(): never {
    throw new TypeError('secret');
  }

  @Mutation(() => String)
  public rename(@Args('name') name: string, @Context() { res }: YogaContext): string {
    res.setHeader('x-renamed', 'yes');

    return name;
  }

  @Subscription(() => Number)
  public async *visits(): AsyncGenerator<{ visits: number }> {
    yield { visits: 1 };
    await next.promise;
    yield { visits: 2 };
  }
}

@Module({
  imports: [GraphQLModule.forRoot({ driver: YogaDriver, autoSchemaFile: true })],
  providers: [UserResolver],
})
class UserModule {}

describe.each(TestApp.adapters)('GraphQL with Yoga on %s', (_name, createAdapter) => {
  let app: INestApplication;

  const ask = async (query: string, headers?: Record<string, string>): Promise<Response> =>
    TestApp.post(app, '/graphql', { query }, headers);

  beforeAll(async () => {
    next = Promise.withResolvers();
    app = await TestApp.start(UserModule, createAdapter());
  });

  afterAll(async () => {
    await app.close();
  });

  it('gives resolvers the request they belong to', async () => {
    // When
    const answers = await crowd.send(async (index) => {
      const response = await ask('{ whoAmI }', { [userHeader]: `user ${index}` });

      return response.json();
    });

    // Then
    expect(answers).toEqual(answers.map((_, index) => ({ data: { whoAmI: `user ${index}` } })));
  });

  it('sends the headers that a resolver sets', async () => {
    // When
    const response = await ask('mutation { rename(name: "Ann") }');

    // Then
    expect(response.headers.get('x-renamed')).toBe('yes');
    expect(await response.json()).toEqual({ data: { rename: 'Ann' } });
  });

  it('hides the details of an unexpected error', async () => {
    // When
    const text = await (await ask('{ break }')).text();

    // Then
    expect(text).toContain('Unexpected error.');
    expect(text).not.toContain('secret');
  });

  it('streams a subscription value by value', async () => {
    // Given
    const response = await ask('subscription { visits }', { accept: 'text/event-stream' });
    const values: string[] = [];

    // When
    for await (const text of response.body?.pipeThrough(new TextDecoderStream()) ?? []) {
      values.push(...(text.match(/"visits":\d/g) ?? []));

      if (values.length === 1) next.resolve();
    }

    // Then
    expect(values).toEqual(['"visits":1', '"visits":2']);
  });
});
