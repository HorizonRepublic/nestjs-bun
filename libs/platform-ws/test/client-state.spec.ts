import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import type { OnGatewayConnection, OnGatewayDisconnect, WsResponse } from '@nestjs/websockets';

import type { BunWsClient } from '../src/index.ts';
import { TestingClient } from '../src/testing/testing-client.ts';
import { TestingGateways } from '../src/testing/testing-gateways.ts';

let prepare: (client: BunWsClient) => void = () => undefined;
let left = Promise.withResolvers<void>();

@WebSocketGateway()
class StateGateway implements OnGatewayConnection, OnGatewayDisconnect {
  public handleConnection(client: BunWsClient): void {
    prepare(client);
  }

  public handleDisconnect(): void {
    left.resolve();
  }

  @SubscribeMessage('echo')
  public echo(@MessageBody() data: unknown): WsResponse<unknown> {
    return { event: 'echo', data };
  }

  @SubscribeMessage('own')
  public sendItself(@ConnectedSocket() client: BunWsClient): void {
    client.send(JSON.stringify({ event: 'own', data: client.readyState }));
  }

  @SubscribeMessage('both')
  public change(@MessageBody() data: Record<string, unknown>): WsResponse<unknown> {
    data['changed'] = true;

    return { event: 'first', data };
  }
}

@WebSocketGateway()
class SecondGateway {
  @SubscribeMessage('both')
  public answer(@MessageBody() data: unknown): WsResponse<unknown> {
    return { event: 'second', data };
  }
}

describe('A client of BunWsAdapter', () => {
  let sut: TestingGateways;

  beforeAll(async () => {
    sut = await TestingGateways.start({ providers: [StateGateway, SecondGateway] });
  });

  afterAll(async () => {
    await sut.app.close();
  });

  beforeEach(() => {
    left = Promise.withResolvers<void>();
  });

  afterEach(() => {
    prepare = (): void => undefined;
  });

  it.each([
    'queue',
    'socket',
    'outbox',
    'goodbye',
    'topicPrefix',
    'settle',
    'transmit',
    'dismiss',
    'isOpen',
    'user',
  ])('may carry a field "%s" of the application, as with WsAdapter', async (name) => {
    // Given
    prepare = (client): void => {
      Object.assign(client, { [name]: [] });
    };

    const client = await TestingClient.open(sut.buildUrl());

    // When
    client.send('echo', 1);
    client.send('own');

    const answers = await client.take(2);

    client.socket.close();
    await left.promise;

    // Then
    expect(answers).toEqual([
      { event: 'echo', data: 1 },
      { event: 'own', data: 1 },
    ]);
  });

  it('sends answers of handlers through a send() that the application has replaced', async () => {
    // Given
    const callbacks: string[] = [];

    prepare = (client): void => {
      const send = client.send.bind(client);

      client.send = (message, ...rest: readonly unknown[]): void => {
        callbacks.push(typeof rest[0]);
        send(JSON.stringify({ wrapped: JSON.parse(typeof message === 'string' ? message : '') }));
      };
    };

    const client = await TestingClient.open(sut.buildUrl());

    // When
    client.send('echo', 1);
    client.send('own');

    // Then
    expect(await client.take(2)).toEqual([
      { wrapped: { event: 'echo', data: 1 } },
      { wrapped: { event: 'own', data: 1 } },
    ]);

    // As WsAdapter does, for its own messages alone
    expect(callbacks).toEqual(['function', 'undefined']);

    client.socket.close();
  });

  it('waits at the end for a replaced send() that sends later', async () => {
    // Given
    prepare = (client): void => {
      const send = client.send.bind(client);

      client.send = (message, callback?: unknown): void => {
        const done = typeof callback === 'function' ? (): unknown => callback() : undefined;

        setTimeout(() => {
          send(message, done);
        }, 50);
      };
    };

    const closing = await TestingGateways.start(
      { providers: [StateGateway] },
      { gracefulShutdown: true },
    );

    const client = await TestingClient.open(closing.buildUrl());
    const answer = client.take(1);

    client.send('echo', 1);
    await Bun.sleep(10);

    // When
    await closing.app.close();

    // Then
    expect(await answer).toEqual([{ event: 'echo', data: 1 }]);
  });

  it('does not wait at the end for an answer that a replaced send() has refused', async () => {
    // Given
    const tried = Promise.withResolvers<void>();

    prepare = (client): void => {
      client.send = (): never => {
        tried.resolve();

        throw new TypeError('refused');
      };
    };

    const closing = await TestingGateways.start(
      { providers: [StateGateway] },
      { gracefulShutdown: true, gracePeriod: 3000 },
    );

    const client = await TestingClient.open(closing.buildUrl());

    client.send('echo', 1);
    await tried.promise;

    // When
    const begun = performance.now();

    await closing.app.close();

    // Then
    expect(performance.now() - begun).toBeLessThan(1500);
    client.socket.close();
  });

  it('works for an application that keeps it in a proxy', async () => {
    // Given
    const seen: unknown[] = [];

    prepare = (client): void => {
      // oxlint-disable-next-line no-restricted-globals -- what an application may do
      const proxy = new Proxy(client, {});

      seen.push(proxy.readyState, proxy.bufferedAmount, proxy.subscribe('a'));
      proxy.ping();
      proxy.send(JSON.stringify({ event: 'proxied' }));
    };

    // When
    const client = await TestingClient.open(sut.buildUrl());

    // Then
    expect(await client.take(1)).toEqual([{ event: 'proxied' }]);
    expect(seen).toEqual([1, 0, true]);
    client.socket.close();
  });

  it('gives each gateway data of its own', async () => {
    // Given
    const client = await TestingClient.open(sut.buildUrl());

    // When
    client.send('both', { a: 1 });

    // Then
    expect(await client.take(2)).toEqual([
      { event: 'first', data: { a: 1, changed: true } },
      { event: 'second', data: { a: 1 } },
    ]);

    client.socket.close();
  });
});
