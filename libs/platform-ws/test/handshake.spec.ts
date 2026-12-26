import { WebSocketGateway } from '@nestjs/websockets';
import type { OnGatewayConnection } from '@nestjs/websockets';

import type { BunHttpRequest } from '@nestjs-bun/platform';

import type {
  BunGatewayOptions,
  BunWsAdapterOptions,
  BunWsClient,
  VerifyClient,
} from '../src/index.ts';
import { TestingClient } from '../src/testing/testing-client.ts';
import { TestingGateways } from '../src/testing/testing-gateways.ts';

const upgradeHeaders = {
  connection: 'Upgrade',
  upgrade: 'websocket',
  'sec-websocket-version': '13',
  'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
};

describe('Handshake of BunWsAdapter', () => {
  let sut: TestingGateways;
  let seen: { client: BunWsClient; request: BunHttpRequest }[];

  const start = async (
    gateway: BunGatewayOptions,
    adapter: BunWsAdapterOptions = {},
  ): Promise<void> => {
    seen = [];

    @WebSocketGateway(gateway)
    class SecretGateway implements OnGatewayConnection {
      public handleConnection(client: BunWsClient, request: BunHttpRequest): void {
        seen.push({ client, request });
      }
    }

    sut = await TestingGateways.start({ providers: [SecretGateway] }, adapter);
  };

  // What a refused client gets, which a WebSocket does not tell
  const ask = async (headers: Record<string, string> = {}): Promise<Response> =>
    fetch(sut.buildUrl().replace('ws:', 'http:'), { headers: { ...upgradeHeaders, ...headers } });

  afterEach(async () => {
    await sut.app.close();
  });

  it.each<[string, VerifyClient]>([
    ['false', (): boolean => false],
    ['a promise of false', async (): Promise<boolean> => Promise.resolve(false)],
    ['nothing', (): undefined => undefined],
    [
      'false to the callback',
      (_info, callback): void => {
        callback(false);
      },
    ],
    ...[null, 0, 700, 99].map((status): [string, VerifyClient] => [
      `false and the status ${String(status)} to the callback`,
      (_info, callback): void => {
        Reflect.apply(callback, undefined, [false, status]);
      },
    ]),
  ])('refuses a client when verifyClient gives %s', async (_name, verifyClient) => {
    // Given
    await start({ verifyClient });

    // When
    const response = await ask();

    // Then
    expect([response.status, await response.text()]).toEqual([401, 'Unauthorized']);
    expect(seen).toEqual([]);
  });

  it('refuses with the status, message and headers of the callback', async () => {
    // Given
    await start({
      verifyClient: (_info, callback): void => {
        setTimeout(() => {
          callback(false, 429, 'later', { 'retry-after': '5' });
        }, 2);
      },
    });

    // When
    const response = await ask();

    // Then
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('5');
    expect(await response.text()).toBe('later');
  });

  it.each([499, 440, 599])('refuses with a status that has no name: %d', async (status) => {
    // Given
    await start({
      verifyClient: (_info, callback): void => {
        callback(false, status, 'expired');
      },
    });

    // When
    const response = await ask();

    // Then
    expect([response.status, await response.text()]).toEqual([status, 'expired']);
  });

  it.each<[string, VerifyClient]>([
    [
      'throws',
      (): never => {
        throw new TypeError('secret');
      },
    ],
    ['rejects', (): Promise<never> => Promise.reject(new TypeError('secret'))],
    [
      'rejects before it calls back',
      (_info, _callback): Promise<never> => Promise.reject(new TypeError('secret')),
    ],
  ])('lets nobody in when verifyClient %s', async (_name, verifyClient) => {
    // Given
    await start({ verifyClient });

    // When
    const response = await ask();

    // Then
    expect([response.status, await response.text()]).toEqual([500, 'Internal Server Error']);
    expect(seen).toEqual([]);
  });

  it('shows the gateway the request, also after the handshake', async () => {
    // Given
    const origins: unknown[] = [];

    await start({
      verifyClient: async ({ origin, secure, req }): Promise<boolean> => {
        await Bun.sleep(1);
        origins.push(origin, secure, req.headers['cookie']);

        return true;
      },
    });

    // When
    const client = await TestingClient.open(sut.buildUrl('/?token=1'), {
      headers: { cookie: 'session=1', origin: 'https://127.0.0.1' },
    });

    await Bun.sleep(5);

    // Then
    expect(origins).toEqual(['https://127.0.0.1', false, 'session=1']);
    expect(seen).toHaveLength(1);

    expect(seen[0]?.request).toMatchObject({
      url: '/?token=1',
      query: { token: '1' },
      ip: '127.0.0.1',
      headers: { cookie: 'session=1' },
    });

    client.socket.close();
  });

  it.each([
    ['https://app.test', 101],
    ['https://evil.test', 403],
    ['https://app.test.evil.test', 403],
    ['null', 403],
    [undefined, 101],
  ])('with allowedOrigins answers a page of %s with %d', async (origin, status) => {
    // Given
    await start({}, { allowedOrigins: ['https://app.test'] });

    // When
    const response = await ask(origin === undefined ? {} : { origin });

    // Then
    expect(response.status).toBe(status);
  });

  it.each([
    ['http://127.0.0.1:5173', 101],
    ['ws://127.0.0.1', 101],
    ['wss://127.0.0.1:5173', 101],
    ['https://app.test', 403],
    ['wss://app.test', 403],
    ['capacitor://127.0.0.1', 403],
  ])('by default answers a page of %s with %d', async (origin, status) => {
    // Given
    await start({});

    // Then
    expect((await ask({ origin })).status).toBe(status);
  });

  it('lets nobody in when the check of the origin fails', async () => {
    // Given
    await start(
      {},
      {
        allowedOrigins: (): never => {
          throw new TypeError('secret');
        },
      },
    );

    // When
    const response = await ask({ origin: 'https://app.test' });

    // Then
    expect([response.status, await response.text()]).toEqual([500, 'Internal Server Error']);
    expect(seen).toEqual([]);
  });

  it('reads the Upgrade header in any case', async () => {
    // Given
    await start({});

    // Then
    expect((await ask({ upgrade: 'WebSocket' })).status).toBe(101);
  });

  it('leaves a plain request on its path to the routes', async () => {
    // Given
    await start({});

    // Then
    expect((await ask({ upgrade: 'h2c' })).status).toBe(404);
  });

  it.each<[string, BunGatewayOptions['handleProtocols'], string]>([
    ['the first one offered', undefined, 'v1'],
    ['the one handleProtocols picks', (offered): string => [...offered].at(-1) ?? '', 'v2'],
    ['none', (): false => false, ''],
  ])('agrees on %s', async (_name, handleProtocols, expected) => {
    // Given
    await start(handleProtocols === undefined ? {} : { handleProtocols });

    // When
    const response = await ask({ 'sec-websocket-protocol': 'v1, v2' });

    // Then
    expect(response.status).toBe(101);
    expect(response.headers.get('sec-websocket-protocol') ?? '').toBe(expected);
    expect(seen[0]?.client.protocol).toBe(expected);
  });

  it.each(['a, a', 'a b', 'a,', ''])('refuses the subprotocols "%s"', async (protocols) => {
    // Given
    await start({});

    // Then
    expect((await ask({ 'sec-websocket-protocol': protocols })).status).toBe(400);
    expect(seen).toEqual([]);
  });

  it.each([false, null])('lets clients in when the checks are off by %p', async (off) => {
    // Given
    await start({ verifyClient: off, handleProtocols: off });

    // When
    const response = await ask({ 'sec-websocket-protocol': 'v1, v2' });

    // Then
    expect([response.status, response.headers.get('sec-websocket-protocol')]).toEqual([101, 'v1']);
  });

  it('lets nobody in when verifyClient is on but no function', async () => {
    // Given
    await start(Object({ verifyClient: 'yes' }));

    // When
    const response = await ask();

    // Then
    expect(response.status).toBe(500);
    expect(seen).toEqual([]);
  });

  it('lets nobody in when handleProtocols fails', async () => {
    // Given
    await start({
      handleProtocols: (): never => {
        throw new TypeError('secret');
      },
    });

    // When
    const response = await ask({ 'sec-websocket-protocol': 'a' });

    // Then
    expect([response.status, await response.text()]).toEqual([500, '']);
    expect(seen).toEqual([]);
  });

  it('refuses a handshake without a key', async () => {
    // Given
    await start({});

    // Then
    expect((await ask({ 'sec-websocket-key': '' })).status).toBe(400);
  });

  it('forgets a client that leaves while it is checked', async () => {
    // Given
    const isChecking = Promise.withResolvers<void>();
    const verdict = Promise.withResolvers<boolean>();

    await start({
      verifyClient: (): Promise<boolean> => {
        isChecking.resolve();

        return verdict.promise;
      },
    });

    const client = new AbortController();

    const answer = fetch(sut.buildUrl().replace('ws:', 'http:'), {
      headers: upgradeHeaders,
      signal: client.signal,
    });

    // When
    await isChecking.promise;
    client.abort();
    await expect(answer).rejects.toMatchObject({ name: 'AbortError' });
    await Bun.sleep(5);
    verdict.resolve(true);
    await Bun.sleep(5);

    // Then
    expect(seen).toEqual([]);
  });
});
