import { AsyncLocalStorage } from 'node:async_hooks';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import type { EventEmitter } from 'node:events';

import { Controller, Get, Module, Param } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import type { BunHttpRequest, BunHttpResponse, NestBunApplication } from '../src/index.ts';
import { BunAdapter } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';

interface RequestStart {
  readonly server: EventEmitter;
  readonly request: BunHttpRequest;
  readonly response: BunHttpResponse;
}

const requestStart = 'http.server.request.start';
const storage = new AsyncLocalStorage<string>();

@Controller()
class ScopesController {
  @Get('scopes/:id')
  public async read(@Param('id') id: string): Promise<object> {
    await Bun.sleep(5);

    return { id, scope: storage.getStore() ?? 'none' };
  }
}

@Module({ controllers: [ScopesController] })
class ScopesModule {}

// As Sentry does it: on the first request it wraps emit() of the server
const wrapServer = (message: unknown): void => {
  const { server }: RequestStart = Object(message);

  if (Object.hasOwn(server, 'emit')) return;

  const emit = server.emit.bind(server);

  server.emit = (event: string | symbol, ...args: unknown[]): boolean => {
    if (event !== 'request') return emit(event, ...args);

    const { url }: BunHttpRequest = Object(args[0]);
    const response: BunHttpResponse = Object(args[1]);

    if (url === '/tool') {
      response.status(202).send('from the tool');

      return true;
    }

    return storage.run(url, () => emit(event, ...args));
  };
};

describe('Requests that a tool follows', () => {
  let app: NestBunApplication;

  const start = async (): Promise<string> => {
    app = await NestFactory.create<NestBunApplication>(ScopesModule, new BunAdapter(), {
      logger: false,
    });

    await app.listen(0, Loopback.host);

    return app.getUrl();
  };

  afterEach(async () => {
    unsubscribe(requestStart, wrapServer);
    await app.close();
  });

  it('run in what the tool has set for each of them', async () => {
    // Given
    subscribe(requestStart, wrapServer);

    const origin = await start();
    const ids = Array.from({ length: 20 }, (_, index) => String(index));

    // When
    const answers = await Promise.all(
      ids.map(async (id) => (await fetch(`${origin}/scopes/${id}`)).json()),
    );

    // Then
    expect(answers).toEqual(ids.map((id) => ({ id, scope: `/scopes/${id}` })));
  });

  it('may be answered by the tool', async () => {
    // Given
    subscribe(requestStart, wrapServer);

    const origin = await start();

    // When
    const response = await fetch(`${origin}/tool`);

    // Then
    expect([response.status, await response.text()]).toEqual([202, 'from the tool']);
  });

  it('reach the listeners of "request" once', async () => {
    // Given
    const seen: string[] = [];

    subscribe(requestStart, wrapServer);

    const origin = await start();

    app.getHttpServer().on('request', ({ url }: BunHttpRequest) => seen.push(url));

    // When
    await fetch(`${origin}/scopes/1`);

    // Then
    expect(seen).toEqual(['/scopes/1']);
  });

  it('are not followed when somebody subscribes after the start', async () => {
    // Given
    const origin = await start();

    subscribe(requestStart, wrapServer);

    // When
    const response = await fetch(`${origin}/scopes/1`);

    // Then
    expect(await response.json()).toEqual({ id: '1', scope: 'none' });
  });
});
