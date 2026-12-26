import { WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import type { OnGatewayConnection, OnGatewayDisconnect } from '@nestjs/websockets';

import type { BunHttpRequest } from '@nestjs-bun/platform';

import type { BunWsClient, BunWsServer } from '../src/index.ts';
import { TestingClient } from '../src/testing/testing-client.ts';
import { TestingGateways } from '../src/testing/testing-gateways.ts';

describe('server.close() of a gateway', () => {
  let sut: TestingGateways;
  let seen: string[];

  @WebSocketGateway()
  class StoreGateway implements OnGatewayConnection, OnGatewayDisconnect {
    @WebSocketServer()
    public server!: BunWsServer;

    public handleConnection(_client: BunWsClient, request: BunHttpRequest): void {
      for (const event of ['aborted', 'error', 'close']) {
        request.on(event, () => seen.push(`request ${event}`));
      }
    }

    public handleDisconnect(): void {
      seen.push('client left');
    }
  }

  const close = (): Promise<Error | undefined> =>
    new Promise((resolve) => {
      sut.app.get(StoreGateway).server.close(resolve);
    });

  beforeEach(async () => {
    seen = [];
    sut = await TestingGateways.start({ providers: [StoreGateway] });
  });

  afterEach(async () => {
    await sut.app.close();
  });

  it('calls back only once the last client has left, as with "ws"', async () => {
    // Given
    const { server } = sut.app.get(StoreGateway);

    await Promise.all([TestingClient.open(sut.buildUrl()), TestingClient.open(sut.buildUrl())]);
    server.on('close', () => seen.push('server closed'));

    // When
    const isClosed = close().then((error) => seen.push(`called back with ${String(error)}`));

    await Bun.sleep(5);
    seen.push('still open');
    for (const client of server.clients) client.close(1001);
    await isClosed;

    // Then
    expect(seen).toEqual([
      'still open',
      'client left',
      'client left',
      'server closed',
      'called back with undefined',
    ]);
  });

  it('calls back in a later turn without clients, for each call before it is over', async () => {
    // When
    const both = [close(), close()].map((one) => one.then((error) => seen.push(String(error))));

    seen.push('called');
    await Promise.all(both);

    // Then
    expect(seen).toEqual(['called', 'undefined', 'undefined']);
    expect(await close()).toMatchObject({ message: 'The server is not running' });
  });

  it('is no failure of the requests of the handshakes', async () => {
    // Given
    const client = await TestingClient.open(sut.buildUrl());

    // When
    client.socket.close();
    await client.closed;
    await close();

    // Then
    expect(seen).toEqual(['client left']);
  });
});
