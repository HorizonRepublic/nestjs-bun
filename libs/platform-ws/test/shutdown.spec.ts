import { SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';
import type { OnGatewayDisconnect } from '@nestjs/websockets';

import type { BunWsAdapterOptions } from '../src/index.ts';
import { TestingClient } from '../src/testing/testing-client.ts';
import { TestingGateways } from '../src/testing/testing-gateways.ts';

@WebSocketGateway()
class SlowGateway implements OnGatewayDisconnect {
  public static calls = 0;
  public static left = 0;
  public static release = Promise.withResolvers<void>();

  public handleDisconnect(): void {
    SlowGateway.left++;
  }

  @SubscribeMessage('slow')
  public async work(): Promise<object> {
    SlowGateway.calls++;
    await SlowGateway.release.promise;

    return { event: 'done', data: null };
  }
}

describe('app.close() with BunWsAdapter', () => {
  let sut: TestingGateways;
  let client: TestingClient;

  const start = async (options: BunWsAdapterOptions = {}): Promise<void> => {
    sut = await TestingGateways.start({ providers: [SlowGateway] }, options);
    client = await TestingClient.open(sut.buildUrl());
  };

  beforeEach(() => {
    SlowGateway.calls = 0;
    SlowGateway.left = 0;
    SlowGateway.release = Promise.withResolvers();
  });

  it('says goodbye to the clients, without waiting for handlers', async () => {
    // Given
    await start();
    client.send('slow');
    await Bun.sleep(5);

    // When
    await sut.app.close();

    // Then
    expect(await client.closed).toEqual({ code: 1001, reason: 'Going Away' });
    expect(SlowGateway.left).toBe(1);
    SlowGateway.release.resolve();
  });

  it('is not held up by a client that has stopped reading', async () => {
    // Given
    await start();

    const stalled = await TestingClient.openStalled(sut.port);
    const startedAt = performance.now();

    // When
    await sut.app.close();

    // Then
    expect(performance.now() - startedAt).toBeLessThan(1000);
    stalled.destroy();
  });

  it('with gracefulShutdown lets handlers answer, but takes nothing new', async () => {
    // Given
    await start({ gracefulShutdown: true });
    client.send('slow');
    await Bun.sleep(5);

    // When
    const isClosed = sut.app.close();

    await Bun.sleep(5);
    client.send('slow');
    await expect(TestingClient.open(sut.buildUrl())).rejects.toThrow('refused');
    SlowGateway.release.resolve();

    // Then
    expect(await client.take(1)).toEqual([{ event: 'done', data: null }]);
    await isClosed;
    expect(await client.closed).toMatchObject({ code: 1001 });
    expect(SlowGateway.calls).toBe(1);
  });

  it('waits no longer than gracePeriod', async () => {
    // Given
    await start({ gracefulShutdown: true, gracePeriod: 50 });
    client.send('slow');
    await Bun.sleep(5);

    const startedAt = performance.now();

    // When
    await sut.app.close();

    // Then
    expect(performance.now() - startedAt).toBeLessThan(1000);
    expect(performance.now() - startedAt).toBeGreaterThan(45);
    SlowGateway.release.resolve();
  });
});
