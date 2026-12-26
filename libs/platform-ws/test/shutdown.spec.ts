import { once } from 'node:events';
import type { Socket } from 'node:net';

import { Logger } from '@nestjs/common';
import type { OnApplicationShutdown } from '@nestjs/common';
import { SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import type { OnGatewayConnection, OnGatewayDisconnect } from '@nestjs/websockets';

import type { BunWsAdapterOptions, BunWsClient, BunWsServer } from '../src/index.ts';
import { TestingClient } from '../src/testing/testing-client.ts';
import { TestingGateways } from '../src/testing/testing-gateways.ts';

@WebSocketGateway()
class SlowGateway implements OnGatewayDisconnect {
  @WebSocketServer()
  public server!: BunWsServer;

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

// Reads a megabyte a second, so that much waits in the system, and sends all the time
const readSlowly = async (client: Socket): Promise<Buffer> => {
  const bytesPerMs = 1000;
  const pingFrame = Buffer.from([0x89, 0x24]);
  const parts: Buffer[] = [];

  const talking = setInterval(() => {
    client.write(TestingClient.frame('hello'));
  }, 20);

  client.on('data', (part: Buffer) => {
    const start = part.indexOf(pingFrame);

    parts.push(part);
    client.pause();

    setTimeout(() => {
      if (start !== -1) client.write(TestingClient.framePong(part.subarray(start + 2, start + 38)));

      client.resume();
    }, part.length / bytesPerMs);
  });

  await once(client, 'close');
  clearInterval(talking);

  return Buffer.concat(parts);
};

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

  afterEach(() => {
    jest.restoreAllMocks();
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

    const outcomes: unknown[] = [];
    const stalled = await TestingClient.openStalled(sut.port);

    for (const waiting of sut.app.get(SlowGateway).server.clients) {
      waiting.send('x'.repeat(2 ** 23), (error) => outcomes.push(error?.name));
    }

    const startedAt = performance.now();

    // When
    await sut.app.close();

    // Then
    expect(performance.now() - startedAt).toBeLessThan(1000);
    expect(outcomes).toContain('SocketClosedError');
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

  it('with gracefulShutdown lets a client go at once that waits for nothing', async () => {
    // Given
    await start({ gracefulShutdown: true });

    const idle = await TestingClient.open(sut.buildUrl());

    client.send('slow');
    await Bun.sleep(5);

    // When
    const isClosed = sut.app.close();

    // Then
    expect(await idle.closed).toMatchObject({ code: 1001 });
    expect(SlowGateway.left).toBe(1);
    SlowGateway.release.resolve();
    await isClosed;
    expect(SlowGateway.left).toBe(2);
  });

  it('with gracefulShutdown gives a slow client the time to read its answers', async () => {
    // Given
    await start({ gracefulShutdown: true, gracePeriod: 1000 });

    const size = 2 ** 23;
    const stalled = await TestingClient.openStalled(sut.port);
    let received = 0;

    for (const waiting of sut.app.get(SlowGateway).server.clients) waiting.send('x'.repeat(size));

    // When
    const isClosed = sut.app.close();

    await Bun.sleep(50);

    stalled.on('data', (part: Buffer) => {
      received += part.length;
    });

    await isClosed;
    await Bun.sleep(20);

    // Then
    expect(received).toBeGreaterThan(size);
    stalled.destroy();
  });

  it.each<[string, (slow: BunWsClient, text: string) => void, number?]>([
    [
      'before',
      (slow, text): void => {
        slow.send(text);
      },
    ],
    [
      'to one that is paused',
      (slow, text): void => {
        slow.send(text);
        slow.pause();
      },
    ],
    [
      'partly while the application closes',
      (slow, text): void => {
        slow.send(text.slice(0, 4e5));

        setTimeout(() => {
          slow.send(text.slice(4e5));
        }, 100);
      },
    ],
    [
      'and then closed by a handler',
      (slow, text): void => {
        setTimeout(() => {
          slow.send(text);
          slow.close(4000, 'done');
          slow.send('too late');
        }, 5);
      },
      4000,
    ],
  ])(
    'with gracefulShutdown gives all to a slow client that goes on sending: what was sent %s',
    async (_when, send, code = 1001) => {
      // Given
      await start({ gracefulShutdown: true });

      const size = 1e6;
      const received = readSlowly(await TestingClient.openStalled(sut.port));
      const [, slow] = sut.app.get(SlowGateway).server.clients;

      client.send('slow');
      setTimeout(SlowGateway.release.resolve, 200);

      if (slow !== undefined) send(slow, 'x'.repeat(size));

      // When
      await sut.app.close();

      // Then
      const bytes = await received;
      const goodbye = bytes.subarray(bytes.lastIndexOf(0x88));

      expect(bytes.filter((byte) => byte === 'x'.charCodeAt(0)).length).toBeGreaterThanOrEqual(
        size,
      );

      expect(goodbye.readUInt16BE(2)).toBe(code);
      expect(bytes.toString('latin1')).not.toContain('too late');
    },
  );

  it('hides the pong of its own ping from the application', async () => {
    // Given
    await start({ gracefulShutdown: true });

    const pongs: string[] = [];

    for (const waiting of sut.app.get(SlowGateway).server.clients) {
      waiting.on('pong', (data: Buffer) => pongs.push(data.toString()));
      waiting.ping('own');
    }

    // When
    await sut.app.close();

    // Then
    expect(await client.closed).toMatchObject({ code: 1001 });
    expect(pongs).toEqual(['own']);
  });

  it('waits no longer than gracePeriod', async () => {
    // Given
    await start({ gracefulShutdown: true, gracePeriod: 50 });
    client.send('slow');
    await Bun.sleep(5);

    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const startedAt = performance.now();

    // When
    await sut.app.close();

    // Then
    expect(performance.now() - startedAt).toBeLessThan(1000);
    expect(performance.now() - startedAt).toBeGreaterThan(45);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('1 clients'));
    SlowGateway.release.resolve();
  });

  it('tells gateways of their clients before the shutdown hooks run', async () => {
    // Given
    const events: string[] = [];

    @WebSocketGateway()
    class LeavingGateway implements OnGatewayDisconnect, OnApplicationShutdown {
      public handleDisconnect(): void {
        events.push('disconnect');
      }

      public onApplicationShutdown(): void {
        events.push('shutdown');
      }
    }

    const leaving = await TestingGateways.start({ providers: [LeavingGateway] });

    await TestingClient.open(leaving.buildUrl());

    // When
    await leaving.app.close();

    // Then
    expect(events).toEqual(['disconnect', 'shutdown']);
  });

  it('logs an error of a "close" listener, and goes on', async () => {
    // Given
    const errors = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    @WebSocketGateway()
    class FailingGateway implements OnGatewayConnection {
      public handleConnection(client: BunWsClient): void {
        client.on('close', () => {
          throw new RangeError('of the application');
        });
      }
    }

    const failing = await TestingGateways.start({ providers: [FailingGateway] });

    await TestingClient.open(failing.buildUrl());

    // When
    await failing.app.close();

    // Then
    expect(errors).toHaveBeenCalledWith(expect.objectContaining({ message: 'of the application' }));
  });
});
