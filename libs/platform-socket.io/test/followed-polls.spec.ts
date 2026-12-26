import { AsyncLocalStorage } from 'node:async_hooks';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import type { EventEmitter } from 'node:events';

import { WebSocketGateway } from '@nestjs/websockets';
import type { OnGatewayConnection } from '@nestjs/websockets';

import type { BunHttpRequest, BunHttpResponse } from '@nestjs-bun/platform';

import { TestingSockets } from '../src/testing/testing-sockets.ts';

const requestStart = 'http.server.request.start';
const storage = new AsyncLocalStorage<number>();
let requests = 0;

// As Sentry does it, to give each request a scope of its own
const wrapServer = (message: unknown): void => {
  const { server }: { server: EventEmitter } = Object(message);

  if (Object.hasOwn(server, 'emit')) return;

  const emit = server.emit.bind(server);

  server.emit = (event: string | symbol, ...args: unknown[]): boolean =>
    event === 'request'
      ? storage.run(++requests, () => emit(event, ...args))
      : emit(event, ...args);
};

describe('Polls that a tool follows', () => {
  const ended: [string, number][] = [];
  let sut: TestingSockets | null = null;

  const noteEnd = (message: unknown): void => {
    const { request, response }: { request: BunHttpRequest; response: BunHttpResponse } =
      Object(message);

    response.once('close', () => ended.push([request.url, response.statusCode]));
  };

  beforeEach(() => {
    subscribe(requestStart, wrapServer);
    subscribe(requestStart, noteEnd);
  });

  afterEach(async () => {
    unsubscribe(requestStart, wrapServer);
    unsubscribe(requestStart, noteEnd);
    await sut?.close();
    ended.length = 0;
  });

  it('connect each client within what the tool has set for its request', async () => {
    // Given
    const seen: unknown[] = [];

    @WebSocketGateway()
    class ScopedGateway implements OnGatewayConnection {
      public handleConnection(): void {
        seen.push(storage.getStore());
      }
    }

    sut = await TestingSockets.start({ providers: [ScopedGateway] });

    // When
    await Promise.all([
      sut.open('/', { transports: ['polling'] }),
      sut.open('/', { transports: ['polling'] }),
    ]);

    // Then
    expect(seen).toEqual([expect.any(Number), expect.any(Number)]);
    expect(new Set(seen).size).toBe(2);
  });

  it.each([
    ['EIO=4&transport=polling', 200],
    ['EIO=4&transport=nope', 400],
  ])('tell the tool when the answer to %s is out', async (query, status) => {
    // Given
    @WebSocketGateway()
    class PlainGateway {}

    sut = await TestingSockets.start({ providers: [PlainGateway] });

    // When
    const response = await sut.ask(query.replace('EIO=4&', ''));

    await response.text();
    await TestingSockets.until(() => ended.length > 0);

    // Then
    expect(response.status).toBe(status);
    expect(ended).toEqual([[expect.stringContaining('/socket.io/'), status]]);
  });
});
