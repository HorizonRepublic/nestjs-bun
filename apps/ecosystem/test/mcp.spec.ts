import { Injectable, Module, UnauthorizedException } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { McpModule, Tool } from '@nestjs/mcp';
import type { McpContext } from '@nestjs/mcp';

import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { z } from 'zod';

import { Meeting } from './testing/meeting.ts';
import { TestApp } from './testing/test-app.ts';

interface UserRequest {
  readonly headers: Record<string, string | undefined>;
}

const userHeader = 'x-user';
let meeting = new Meeting();

// Ends the export only when the client has seen its progress
let finish = Promise.withResolvers<void>();
let aborted = Promise.withResolvers<void>();

@Injectable()
class OrdersTools {
  @Tool({
    name: 'find',
    description: 'Finds an order',
    inputSchema: z.object({ id: z.string() }),
  })
  public async find({ id }: { id: string }, context: McpContext<UserRequest>): Promise<object> {
    await meeting.join();

    return { id, user: context.request?.headers[userHeader] };
  }

  @Tool({ name: 'export', description: 'Tells of its progress' })
  public async export(_input: object, context: McpContext): Promise<string> {
    context.signal.addEventListener('abort', () => {
      aborted.resolve();
    });

    await context.reportProgress(1, 2);
    await Promise.race([finish.promise, aborted.promise]);

    return 'exported';
  }

  @Tool({ name: 'refuse', description: 'Always fails' })
  public refuse(): void {
    throw new UnauthorizedException('Not for you');
  }
}

@Module({
  imports: [McpModule.forRoot({ name: 'orders', version: '1.0.0' })],
  providers: [OrdersTools],
})
class OrdersModule {}

describe.each(TestApp.adapters)('@nestjs/mcp on %s', (_name, createAdapter) => {
  let app: INestApplication;
  let url: URL;

  const connect = async (user = 'ann', mode: 'auto' | 'legacy' = 'auto'): Promise<Client> => {
    const client = new Client({ name: 'test', version: '1.0.0' }, { versionNegotiation: { mode } });

    const headers = { [userHeader]: user };

    await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers } }));

    return client;
  };

  beforeAll(async () => {
    app = await TestApp.start(OrdersModule, createAdapter());
    url = new URL('/mcp', await app.getUrl());
  });

  beforeEach(() => {
    meeting = new Meeting();
    finish = Promise.withResolvers();
    aborted = Promise.withResolvers();
  });

  afterAll(async () => {
    await app.close();
  });

  it.each([
    ['of today', 'auto'],
    ['of 2025', 'legacy'],
  ] as const)(
    'lists its tools and tells of an error in one by the protocol %s',
    async (_era, mode) => {
      // Given
      const client = await connect('ann', mode);

      // When
      const { tools } = await client.listTools();
      const refused = await client.callTool({ name: 'refuse' });

      await client.close();

      // Then
      expect(tools.map(({ name }) => name).toSorted()).toEqual(['export', 'find', 'refuse']);

      expect(refused).toMatchObject({
        isError: true,
        content: [{ text: expect.stringContaining('Not for you') }],
      });
    },
  );

  it('gives calls that run at once the request of each', async () => {
    // Given
    const users = Array.from({ length: 20 }, (_, index) => `user-${index}`);
    const clients = await Promise.all(users.map((user) => connect(user)));

    meeting = new Meeting(users.length);

    // When
    const answers = await Promise.all(
      clients.map((client, index) =>
        client.callTool({ name: 'find', arguments: { id: String(index) } }),
      ),
    );

    await Promise.all(clients.map((client) => client.close()));

    // Then
    expect(answers.map(({ content: [part] }) => JSON.parse(Object(part).text))).toEqual(
      users.map((user, index) => ({ id: String(index), user })),
    );
  });

  it('streams the progress of a call before its answer', async () => {
    // Given
    const client = await connect();
    const progress: number[] = [];

    // When
    const answer = await client.callTool(
      { name: 'export' },
      {
        onprogress: (step): void => {
          progress.push(step.progress);
          finish.resolve();
        },
      },
    );

    await client.close();

    // Then
    expect(progress).toEqual([1]);
    expect(answer.content).toEqual([{ type: 'text', text: 'exported' }]);
  });

  it('tells a tool that its client has given up', async () => {
    // Given
    const client = await connect();
    const call = new AbortController();

    // When
    const answer = client.callTool(
      { name: 'export' },
      {
        signal: call.signal,
        onprogress: (): void => {
          call.abort();
        },
      },
    );

    // Then
    await expect(answer).rejects.toThrow('abort');
    await expect(aborted.promise).resolves.toBeUndefined();
    await client.close();
  });
});
