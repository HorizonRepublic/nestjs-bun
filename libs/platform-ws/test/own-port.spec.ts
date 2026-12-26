import type { Type } from '@nestjs/common';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ConnectedSocket, SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';
import type { OnGatewayConnection } from '@nestjs/websockets';

import type { BunHttpRequest } from '@nestjs-bun/platform';
import { BunAdapter } from '@nestjs-bun/platform';

import { BunWsAdapter, GatewayPortError } from '../src/index.ts';
import type { BunGatewayOptions, BunWsAdapterOptions, BunWsClient } from '../src/index.ts';
import { TestingClient } from '../src/testing/testing-client.ts';
import { TestingGateways } from '../src/testing/testing-gateways.ts';

const host = '127.0.0.1';

// Below those the system gives to connections, which take a port before a test can open it
const firstPort = 20_000;
const portCount = 10_000;

const findFreePort = async (): Promise<number> => {
  const port = firstPort + Math.floor(Math.random() * portCount);

  try {
    await Bun.serve({ port, fetch: () => new Response() }).stop(true);

    return port;
  } catch {
    return findFreePort();
  }
};

const buildGateway = (port: number, options: BunGatewayOptions, name: string): Type => {
  @WebSocketGateway(port, options)
  class PortGateway implements OnGatewayConnection {
    public handleConnection(client: BunWsClient, { ip }: BunHttpRequest): void {
      client.data['ip'] = ip;
    }

    @SubscribeMessage('ip')
    public tellIp(@ConnectedSocket() client: BunWsClient): object {
      return { event: 'ip', data: client.data['ip'] };
    }

    @SubscribeMessage('who')
    public answer(): object {
      return { event: 'who', data: name };
    }
  }

  return PortGateway;
};

describe('Gateways of an application that listens already', () => {
  @Module({})
  class EmptyModule {}

  it.each<[string, BunWsAdapterOptions, BunGatewayOptions | null, BunGatewayOptions, boolean]>([
    ['as the first, with the default', {}, null, { maxPayload: 2 ** 20 }, true],
    ['as the first, with more', {}, null, { maxPayload: 2 ** 20 + 1 }, false],
    ['with a larger maxPayload', {}, { maxPayload: 100 }, { maxPayload: 101 }, false],
    ['with a larger one of the adapter', { maxPayload: 5e6 }, { maxPayload: 100 }, {}, false],
    ['with an equal one', {}, { maxPayload: 100 }, { maxPayload: 100 }, true],
    ['without one', {}, { maxPayload: 100 }, {}, true],
    ['with as much as there is', { maxPayload: Infinity }, {}, {}, true],
  ])('open unless Bun was told of less: %s', async (_name, options, first, late, isOpen) => {
    // Given
    const app = await NestFactory.create(EmptyModule, new BunAdapter(), { logger: false });
    const adapter = new BunWsAdapter(app, options);

    app.useWebSocketAdapter(adapter);
    if (first !== null) adapter.create(0, { path: '/first', ...first });
    await app.listen(0, host);

    // When
    const outcome = ((): unknown => {
      try {
        return adapter.create(0, { path: '/late', ...late });
      } catch (error) {
        return error;
      }
    })();

    await app.close();

    // Then
    expect(outcome).toMatchObject(isOpen ? { path: '/late' } : { name: 'GatewayConflictError' });
  });
});

describe('Gateways on a port of their own', () => {
  let sut: TestingGateways | undefined;
  let port: number;

  const start = async (providers: Type[], options: BunWsAdapterOptions = {}): Promise<void> => {
    sut = await TestingGateways.start({ providers }, options);
  };

  const ask = async (path: string): Promise<unknown> => {
    const client = await TestingClient.open(`ws://${host}:${port}${path}`);

    client.send('who');

    const [answer] = await client.take(1);

    client.socket.close();

    return answer;
  };

  beforeEach(async () => {
    sut = undefined;
    port = await findFreePort();
  });

  afterEach(async () => {
    await sut?.app.close();
  });

  it('share it by their paths', async () => {
    // Given
    await start([
      buildGateway(port, { host }, 'first'),
      buildGateway(port, { host, path: '/second' }, 'second'),
    ]);

    // Then
    expect(await ask('/')).toEqual({ event: 'who', data: 'first' });
    expect(await ask('/second')).toEqual({ event: 'who', data: 'second' });
    await expect(ask('/third')).rejects.toThrow('refused');
  });

  it('believe the proxies of trustProxy', async () => {
    // Given
    await start([buildGateway(port, { host }, 'only')], { trustProxy: 'loopback' });

    const client = await TestingClient.open(`ws://${host}:${port}/`, {
      headers: { 'x-forwarded-for': '203.0.113.7' },
    });

    // When
    client.send('ip');

    // Then
    expect(await client.take(1)).toEqual([{ event: 'ip', data: '203.0.113.7' }]);
    client.socket.close();
  });

  it('answer a plain request with 426', async () => {
    // Given
    await start([buildGateway(port, { host }, 'only')]);

    // When
    const response = await fetch(`http://${host}:${port}/`);

    // Then
    expect([response.status, await response.text()]).toEqual([426, 'Upgrade Required']);
  });

  it('free it with the application', async () => {
    // Given
    await start([buildGateway(port, { host }, 'only')]);
    await sut?.app.close();
    sut = undefined;

    // When
    const again = Bun.serve({ port, hostname: host, fetch: () => new Response('free') });

    // Then
    expect(await (await fetch(again.url)).text()).toBe('free');
    await again.stop(true);
  });

  it('read messages with a parser that is set later', async () => {
    // Given
    const adapter = new BunWsAdapter();
    const server = adapter.create(port, { host });
    const asked = Promise.withResolvers<unknown>();

    server.on('connection', (client: BunWsClient) => {
      adapter.bindMessageHandlers(client, [
        {
          message: 'plain',
          isAckHandledManually: false,
          callback: (data: unknown): Promise<void> => {
            asked.resolve(data);

            return Promise.resolve();
          },
        },
      ]);
    });

    // When
    adapter.setMessageParser((message) => ({ event: 'plain', data: String(message) }));

    const client = await TestingClient.open(`ws://${host}:${port}`);

    client.socket.send('no JSON');

    // Then
    expect(await asked.promise).toBe('no JSON');
    client.socket.close();
    await adapter.close(server);
    await adapter.dispose();
  });

  it('stop the start when it is taken, until it is free', async () => {
    // Given
    const taken = Bun.serve({ port, hostname: host, fetch: () => new Response() });
    const adapter = new BunWsAdapter();

    expect(() => adapter.create(port, { host })).toThrow(GatewayPortError);
    expect(() => adapter.create(port, { host })).toThrow(expect.objectContaining({ port }));
    await taken.stop(true);

    // When
    adapter.create(port, { host });

    // Then
    expect((await fetch(`http://${host}:${port}/`)).status).toBe(426);
    await adapter.dispose();
  });

  it.each<[string, BunGatewayOptions, BunGatewayOptions]>([
    ['another host', { host }, { path: '/b' }],
    ['a larger maxPayload', { host, maxPayload: 10 }, { host, path: '/b', maxPayload: 20 }],
  ])('refuse %s for the second gateway', async (_name, first, second) => {
    await expect(
      start([buildGateway(port, first, 'a'), buildGateway(port, second, 'b')]),
    ).rejects.toMatchObject({ name: 'GatewayConflictError' });
  });
});
