import { AsyncLocalStorage } from 'node:async_hooks';
import { setTimeout as wait } from 'node:timers/promises';

import { SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';
import type { OnGatewayConnection, OnGatewayInit } from '@nestjs/websockets';

import type { BunWsServer, HandleProtocols, VerifyClient } from '../src/index.ts';
import { TestingClient } from '../src/testing/testing-client.ts';
import { TestingGateways } from '../src/testing/testing-gateways.ts';

const storage = new AsyncLocalStorage<string>();

describe('The async context of verifyClient', () => {
  it.each<[string, VerifyClient]>([
    [
      'around the callback',
      ({ req }, callback): void => {
        storage.run(req.url, () => {
          callback(true);
        });
      },
    ],
    [
      'around a late callback',
      async ({ req }, callback): Promise<void> => {
        await wait(2);

        storage.run(req.url, () => {
          callback(true);
        });
      },
    ],
    [
      'by enterWith()',
      ({ req }): boolean => {
        storage.enterWith(req.url);

        return true;
      },
    ],
  ])('reaches handleConnection() of that client alone: set %s', async (_way, verifyClient) => {
    // Given
    const seen: unknown[] = [];

    @WebSocketGateway({ verifyClient })
    class ScopedGateway implements OnGatewayConnection {
      public handleConnection(): void {
        seen.push(storage.getStore());
      }

      @SubscribeMessage('store')
      public tell(): object {
        return { event: 'store', data: storage.getStore() ?? 'none' };
      }
    }

    const sut = await TestingGateways.start({ providers: [ScopedGateway] });

    // When
    const first = await TestingClient.open(sut.buildUrl('/?1'));
    const second = await TestingClient.open(sut.buildUrl('/?2'));

    first.send('store');

    const answers = await first.take(1);

    first.socket.close();
    second.socket.close();
    await sut.app.close();

    // Then: messages come from the network, as on Node
    expect(seen).toEqual(['/?1', '/?2']);
    expect(answers).toEqual([{ event: 'store', data: 'none' }]);
  });

  it('goes from verifyClient through handleProtocols and "headers" to handleConnection()', async () => {
    // Given
    const seen: unknown[] = [];

    const note = (next: string): void => {
      seen.push(storage.getStore());
      storage.enterWith(next);
    };

    const verifyClient: VerifyClient = (_info, callback): void => {
      storage.run('verified', () => {
        callback(true);
      });
    };

    const handleProtocols: HandleProtocols = () => {
      note('protocol');

      return 'json';
    };

    @WebSocketGateway({ verifyClient, handleProtocols })
    class ChainedGateway implements OnGatewayInit, OnGatewayConnection {
      public afterInit(server: BunWsServer): void {
        server.on('headers', () => {
          note('headers');
        });
      }

      public handleConnection(): void {
        seen.push(storage.getStore());
      }
    }

    const sut = await TestingGateways.start({ providers: [ChainedGateway] });

    // When
    const client = await TestingClient.open(sut.buildUrl('/'), { protocols: ['json'] });

    client.socket.close();
    await sut.app.close();

    // Then
    expect(seen).toEqual(['verified', 'protocol', 'headers']);
    expect(storage.getStore()).toBeUndefined();
  });
});
