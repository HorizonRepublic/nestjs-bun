import { AsyncLocalStorage } from 'node:async_hooks';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import type { EventEmitter } from 'node:events';

import { WebSocketGateway } from '@nestjs/websockets';
import type { OnGatewayConnection } from '@nestjs/websockets';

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
  it('connect each client within what the tool has set for its request', async () => {
    // Given
    const seen: unknown[] = [];

    @WebSocketGateway()
    class ScopedGateway implements OnGatewayConnection {
      public handleConnection(): void {
        seen.push(storage.getStore());
      }
    }

    subscribe(requestStart, wrapServer);

    const sut = await TestingSockets.start({ providers: [ScopedGateway] });

    // When
    await Promise.all([
      sut.open('/', { transports: ['polling'] }),
      sut.open('/', { transports: ['polling'] }),
    ]);

    // Then
    expect(seen).toEqual([expect.any(Number), expect.any(Number)]);
    expect(new Set(seen).size).toBe(2);

    unsubscribe(requestStart, wrapServer);
    await sut.close();
  });
});
