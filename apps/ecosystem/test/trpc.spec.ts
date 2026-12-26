import { ConsoleLogger, Inject, Injectable, Module } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';

import { createTRPCUntypedClient, httpBatchLink, httpBatchStreamLink } from '@trpc/client';
import type { TRPCUntypedClient } from '@trpc/client';
import { TRPCError } from '@trpc/server';
import type { AnyRouter } from '@trpc/server';
import { Ctx, Input, Mutation, Query, Router, TRPCModule } from 'nestjs-trpc';
import type { ContextOptions, TRPCContext } from 'nestjs-trpc';
import { z } from 'zod';

import { Meeting } from './testing/meeting.ts';
import { TestApp } from './testing/test-app.ts';

interface UserContext extends Record<string, unknown> {
  readonly user: unknown;
}

const userHeader = 'x-user';
let meeting = new Meeting();

// Ends the slow answer only when the test has read the quick one
let finish = Promise.withResolvers<void>();

@Injectable()
class CatsService {
  public find(id: string): object {
    if (id === 'none') throw new TRPCError({ code: 'NOT_FOUND', message: 'No such cat' });

    return { id };
  }
}

@Injectable()
class UserContextFactory implements TRPCContext {
  public create({ req }: ContextOptions): UserContext {
    return { user: req.headers[userHeader] };
  }
}

@Router({ alias: 'cats' })
class CatsRouter {
  constructor(@Inject(CatsService) private readonly cats: CatsService) {}

  @Query({ input: z.object({ id: z.string() }) })
  public find(@Input('id') id: string): object {
    return this.cats.find(id);
  }

  @Mutation({ input: z.object({ name: z.string().min(2) }) })
  public add(@Input('name') name: string): object {
    return { added: name };
  }

  @Query()
  public async user(@Ctx() { user }: UserContext): Promise<unknown> {
    await meeting.join();

    return user;
  }

  @Query()
  public async slow(): Promise<string> {
    await finish.promise;

    return 'slow';
  }
}

@Module({
  imports: [TRPCModule.forRoot({ context: UserContextFactory })],
  providers: [CatsRouter, CatsService, UserContextFactory],
})
class CatsModule {}

describe.each(TestApp.adapters)('nestjs-trpc on %s', (_name, createAdapter) => {
  let app: INestApplication;
  let url: string;

  const createClient = (user = 'ann'): TRPCUntypedClient<AnyRouter> =>
    createTRPCUntypedClient({ links: [httpBatchLink({ url, headers: { [userHeader]: user } })] });

  beforeAll(async () => {
    // It tells of each procedure by a logger of its own
    jest.spyOn(ConsoleLogger.prototype, 'log').mockReturnValue();
    app = await TestApp.start(CatsModule, createAdapter());
    url = `${await app.getUrl()}/trpc`;
  });

  beforeEach(() => {
    meeting = new Meeting();
  });

  afterAll(async () => {
    await app.close();
    jest.restoreAllMocks();
  });

  it('answers a batch of queries and a mutation with a body', async () => {
    // Given
    const client = createClient();

    // When
    const cats = await Promise.all([
      client.query('cats.find', { id: '1' }),
      client.query('cats.find', { id: '2' }),
    ]);

    const added = await client.mutation('cats.add', { name: 'Tom' });

    // Then
    expect(cats).toEqual([{ id: '1' }, { id: '2' }]);
    expect(added).toEqual({ added: 'Tom' });
  });

  it.each([
    ['cats.find', { id: 'none' }, 'NOT_FOUND', 404],
    ['cats.find', { id: 5 }, 'BAD_REQUEST', 400],
    ['cats.unknown', {}, 'NOT_FOUND', 404],
  ])('tells the client why %s with %j failed', async (path, input, code, httpStatus) => {
    await expect(createClient().query(path, input)).rejects.toMatchObject({
      data: { code, httpStatus },
    });
  });

  it('gives calls that run at once a context each', async () => {
    // Given
    const users = Array.from({ length: 20 }, (_, index) => `user-${index}`);

    meeting = new Meeting(users.length);

    // When
    const answers = await Promise.all(users.map((user) => createClient(user).query('cats.user')));

    // Then
    expect(answers).toEqual(users);
  });

  it('sends a part of a streamed batch before the others are ready', async () => {
    // Given
    const client = createTRPCUntypedClient({ links: [httpBatchStreamLink({ url })] });

    finish = Promise.withResolvers();

    // When
    const slow = client.query('cats.slow');
    const quick = await client.query('cats.find', { id: '1' });

    finish.resolve();

    // Then
    expect([quick, await slow]).toEqual([{ id: '1' }, 'slow']);
  });
});
