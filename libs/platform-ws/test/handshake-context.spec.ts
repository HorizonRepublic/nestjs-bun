import { AsyncLocalStorage } from 'node:async_hooks';
import { setTimeout as wait } from 'node:timers/promises';

import { SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';
import type { OnGatewayConnection } from '@nestjs/websockets';

import type { VerifyClient } from '../src/index.ts';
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
});
