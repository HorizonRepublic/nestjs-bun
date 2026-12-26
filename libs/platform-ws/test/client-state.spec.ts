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
    prepare = (client): void => {
      const send = client.send.bind(client);

      client.send = (message): void => {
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
