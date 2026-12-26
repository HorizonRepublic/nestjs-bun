import { once } from 'node:events';

import { WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import type { OnGatewayConnection, OnGatewayDisconnect } from '@nestjs/websockets';

import type { BunHttpRequest } from '@nestjs-bun/platform';

import type { BunWsClient, BunWsServer } from '../src/index.ts';
import { TestingClient } from '../src/testing/testing-client.ts';
import { TestingGateways } from '../src/testing/testing-gateways.ts';

describe('server.close() of a gateway', () => {
  let sut: TestingGateways;
  let seen: string[];
  let last: BunHttpRequest | undefined;

  @WebSocketGateway()
  class StoreGateway implements OnGatewayConnection, OnGatewayDisconnect {
    @WebSocketServer()
    public server!: BunWsServer;

    public handleConnection(client: BunWsClient, request: BunHttpRequest): void {
      for (const event of ['aborted', 'error', 'close']) {
        request.on(event, () => seen.push(`request ${event}`));
      }

      last = request;
      if (request.query['refused'] === '1') client.terminate();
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

  it.each(['/', '/?refused=1'])(
    'is no failure of the request of a handshake, also when its gateway refuses it: %s',
    async (path) => {
      // Given
      const socket = new WebSocket(sut.buildUrl(path));

      // When
      await new Promise((resolve) => {
        socket.addEventListener('open', () => {
          socket.close();
        });

        socket.addEventListener('close', resolve);
      });

      await close();

      // Then
      expect(seen).toEqual(['client left']);
      expect([last?.destroyed, last?.aborted, last?.upgrade]).toEqual([false, false, true]);
    },
  );

  it('takes null for a callback, and tells "close" again for each later call, as "ws" does', async () => {
    // Given
    const { server } = sut.app.get(StoreGateway);

    // When
    Reflect.apply(server.close.bind(server), undefined, [null]);
    await once(server, 'close');
    server.close();

    // Then
    expect(await once(server, 'close')).toEqual([]);
  });
});
