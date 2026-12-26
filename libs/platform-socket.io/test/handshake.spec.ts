import { Logger } from '@nestjs/common';
import { SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';
import type { OnGatewayConnection, OnGatewayDisconnect } from '@nestjs/websockets';

import type { Socket } from 'socket.io';

import type { BunAdapterOptions } from '@nestjs-bun/platform';

import type { IoServerOptions } from '../src/index.ts';
import { TestingSockets } from '../src/testing/testing-sockets.ts';

const upgradeHeaders = {
  connection: 'Upgrade',
  upgrade: 'websocket',
  'sec-websocket-version': '13',
  'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
};

const app = 'https://app.test';

// Without a length, as nobody knows it before the end
const cut = (text: string): ReadableStream =>
  new ReadableStream({
    start: (controller): void => {
      for (const part of text) controller.enqueue(part);
      controller.close();
    },
  });

describe('Handshake of BunIoAdapter', () => {
  let sut: TestingSockets;
  let seen: string[];
  let atConnection: (socket: Socket) => void;
  let connected: PromiseWithResolvers<void>;
  let disconnected: PromiseWithResolvers<unknown>;

  const start = async (
    options: Partial<IoServerOptions>,
    http?: BunAdapterOptions,
  ): Promise<void> => {
    seen = [];
    atConnection = (): void => undefined;
    connected = Promise.withResolvers();
    disconnected = Promise.withResolvers();

    @WebSocketGateway(options)
    class SecretGateway implements OnGatewayConnection, OnGatewayDisconnect {
      public handleConnection(socket: Socket): void {
        seen.push(socket.handshake.address);
        atConnection(socket);
        connected.resolve();
      }

      public handleDisconnect(_client: Socket, reason?: unknown): void {
        disconnected.resolve(reason);
      }

      @SubscribeMessage('echo')
      public echo(): number {
        return 1;
      }
    }

    // Upgrades by fetch() answer no ping, for which closing would wait
    sut = await TestingSockets.start(
      { providers: [SecretGateway] },
      {},
      { shutdownTimeout: 50, ...http },
    );
  };

  const poll = (headers: Record<string, string> = {}): Promise<Response> =>
    sut.ask('transport=polling', { headers });

  const upgrade = (headers: Record<string, string> = {}): Promise<Response> =>
    sut.ask('transport=websocket', { headers: { ...upgradeHeaders, ...headers } });

  // The id of a client that polls
  const openPolling = async (): Promise<string> => {
    const packet = await (await poll()).text();
    const { sid }: { sid: string } = JSON.parse(packet.slice(1));

    return sid;
  };

  afterEach(async () => {
    await sut.close();
  });

  it.each(['a.test:99999', 'a b', 'a%zz'])(
    'refuses the host %p without a word in the log',
    async (host) => {
      // Given
      const errors = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

      await start({});

      // When
      const { status } = await poll({ host });

      // Then
      expect(status).toBe(400);
      expect(errors).not.toHaveBeenCalled();
      errors.mockRestore();
    },
  );

  describe('origin', () => {
    it.each<[string, IoServerOptions['cors'] | undefined, number, number]>([
      [app, undefined, 403, 403],
      ['http://127.0.0.1:5173', undefined, 200, 101],
      [app, { origin: app }, 200, 101],
      [app, { origin: [/\.test$/] }, 200, 101],
      ['https://evil.test.example', { origin: [/\.test$/] }, 403, 403],
      ['https://evil.test', { origin: app }, 403, 403],
      ['https://evil.test', { origin: '*' }, 200, 101],
      ['https://evil.test', { origin: true }, 200, 101],
      ['https://evil.test', { credentials: true }, 200, 101],
      ['https://evil.test', { origin: false }, 403, 403],
      ['wss://127.0.0.1', undefined, 200, 101],
      ['wss://evil.test', undefined, 403, 403],
    ])(
      'of %s with cors %p answers polling %d, WebSocket %d',
      async (origin, cors, polling, webSocket) => {
        // Given
        await start(cors === undefined ? {} : { cors });

        // When
        const answers = [await poll({ origin }), await upgrade({ origin })];

        // Then
        expect(answers.map(({ status }) => status)).toEqual([polling, webSocket]);
      },
    );

    it.each<[string, unknown, number]>([
      ['true', true, 200],
      ['a list', [app], 200],
      ['another origin', 'https://other.test', 403],
      ['false', false, 403],
      ['nothing', undefined, 403],
      ['a wrong value', 'app.test', 500],
    ])('asks a function that calls back with %s', async (_name, answer, status) => {
      // Given
      await start({
        cors: {
          origin: (_origin, callback): void => {
            // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what JavaScript may pass
            callback(null, answer as boolean);
          },
        },
      });

      // Then
      expect((await poll({ origin: app })).status).toBe(status);
      expect((await poll()).status).toBe(200);
    });

    it.each<[string, NonNullable<IoServerOptions['cors']>]>([
      [
        'for the origin',
        {
          origin: (origin, callback): void => {
            callback(null, origin);
          },
        },
      ],
      [
        'for the request',
        ({ headers }, callback): void => {
          callback(null, { origin: headers.origin ?? '' });
        },
      ],
    ])('lets every page in for a function %s that gives its origin back', async (_what, cors) => {
      // Given
      await start({ cors });

      // When
      const origins = ['null', 'http://E.test', app];
      const polled = await Promise.all(origins.map((origin) => poll({ origin })));
      const upgraded = await Promise.all(origins.map((origin) => upgrade({ origin })));

      // Then
      expect(polled.map(({ headers }) => headers.get('access-control-allow-origin'))).toEqual(
        origins,
      );

      expect(polled.map(({ status }) => status)).toEqual([200, 200, 200]);
      expect(upgraded.map(({ status }) => status)).toEqual([101, 101, 101]);
      expect((await poll()).status).toBe(200);
    });

    it.each<[string, IoServerOptions['cors'] | undefined, number, number]>([
      ['a setting that is undefined', { origin: undefined }, 403, 200],
      [
        'a function whose lookup finds nothing',
        (_request, callback): void => {
          callback(null, { origin: undefined });
        },
        403,
        200,
      ],
      [
        'a function with a list that names the page',
        ({ headers }, callback): void => {
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what JavaScript passes for a client without one
          callback(null, { origin: [headers.origin as string, 'https://other.test'] });
        },
        200,
        200,
      ],
    ])('for %s answers a page and a client without one', async (_what, cors, page, unnamed) => {
      // Given
      await start(cors === undefined ? {} : { cors });

      // Then
      expect((await poll({ origin: app })).status).toBe(page);
      expect((await poll()).status).toBe(unnamed);
    });

    it('refuses as Node does what the function calls an error, also without an origin', async () => {
      // Given
      const errors = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

      await start({
        cors: {
          origin: (origin, callback): void => {
            if (origin === app) callback(null, true);
            else callback(new Error('Not allowed by CORS'));
          },
        },
      });

      // When
      const answers = await Promise.all([
        poll({ origin: app }),
        poll({ origin: 'https://evil.test' }),
        upgrade({ origin: 'https://evil.test' }),
        poll(),
        upgrade(),
        poll({ 'sec-fetch-site': 'same-origin' }),
      ]);

      // Then
      expect(answers.map(({ status }) => status)).toEqual([200, 400, 400, 400, 400, 200]);
      expect(await answers[1].json()).toEqual({ code: 3, message: 'Bad request' });
      expect(errors).not.toHaveBeenCalled();
      errors.mockRestore();
    });

    it.each<[string, () => never | Promise<never>]>([
      [
        'throws',
        (): never => {
          throw new TypeError('secret');
        },
      ],
      ['rejects', (): Promise<never> => Promise.reject(new TypeError('secret'))],
    ])('refuses as with an error when the function %s, and logs it', async (_name, fail) => {
      // Given
      const log = jest.spyOn(Logger.prototype, 'error').mockReturnValue();

      await start({
        cors: {
          // oxlint-disable-next-line typescript/no-misused-promises -- async functions are passed too
          origin: fail,
        },
      });

      // When
      const response = await upgrade({ origin: app });

      // Then
      expect([response.status, await response.json()]).toEqual([
        400,
        { code: 3, message: 'Bad request' },
      ]);

      expect(seen).toEqual([]);
      expect(log.mock.calls).toEqual([[new TypeError('secret')]]);
      log.mockRestore();
    });

    it('allows credentials for true alone, not for a text', async () => {
      // Given
      await start({ cors: { origin: app, ...Object({ credentials: 'false' }) } });

      // When
      const { headers } = await poll({ origin: app });

      // Then
      expect(headers.get('access-control-allow-origin')).toBe(app);
      expect(headers.get('access-control-allow-credentials')).toBeNull();
    });

    it('names no page when a function lets every one in with "*"', async () => {
      // Given: the next page is let in by its name
      await start({
        cors: {
          credentials: true,
          origin: (origin, callback): void => {
            callback(null, origin === app ? origin : '*');
          },
        },
      });

      // When
      const answers = await Promise.all(
        ['http://evil.test', app].map((origin) => poll({ origin })),
      );

      // Then
      expect(answers.map(({ status }) => status)).toEqual([200, 200]);

      expect(answers.map(({ headers }) => headers.get('access-control-allow-origin'))).toEqual([
        '*',
        app,
      ]);
    });

    it('answers a preflight with optionsSuccessStatus', async () => {
      // Given
      await start({ cors: { origin: app, optionsSuccessStatus: 200 } });

      // When
      const { status, headers } = await sut.ask('transport=polling', {
        method: 'OPTIONS',
        headers: { origin: app, 'access-control-request-method': 'POST' },
      });

      // Then
      expect([status, headers.get('access-control-allow-origin')]).toEqual([200, app]);
    });

    it.each<[unknown, string]>([
      [['x-token'], 'x-token'],
      [[], ''],
      [new Set(['x-token']), ''],
    ])('keeps to the older name of allowedHeaders: %p', async (headers, expected) => {
      // Given
      const older: object = { origin: app, headers };

      await start({ cors: older });

      // When
      const preflight = await sut.ask('transport=polling', {
        method: 'OPTIONS',
        headers: {
          origin: app,
          'access-control-request-method': 'POST',
          'access-control-request-headers': 'x-other',
        },
      });

      // Then
      expect(preflight.headers.get('access-control-allow-headers') ?? '').toBe(expected);
    });

    it('tells the browser what the page may do', async () => {
      // Given
      await start({ cors: { origin: app, credentials: true, allowedHeaders: ['x-token'] } });

      // When
      const answer = await poll({ origin: app });

      const preflight = await sut.ask('transport=polling', {
        method: 'OPTIONS',
        headers: { origin: app, 'access-control-request-method': 'POST' },
      });

      // Then
      expect(answer.headers.get('access-control-allow-origin')).toBe(app);
      expect(answer.headers.get('access-control-allow-credentials')).toBe('true');
      expect(answer.headers.get('vary')).toBe('Origin');
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get('access-control-allow-headers')).toBe('x-token');
      expect((await poll()).headers.get('access-control-allow-origin')).toBeNull();
    });
  });

  describe('allowRequest', () => {
    it('lets nobody in when it is on but no function', async () => {
      // Given
      await start(Object({ allowRequest: 'yes' }));

      // When
      const answer = await poll();

      // Then
      expect(answer.status).toBe(403);
      expect(seen).toEqual([]);
    });

    it.each([false, null])('lets clients in when it is off by %p', async (off) => {
      // Given
      await start(Object({ allowRequest: off }));

      // When
      const answer = await poll();

      // Then
      expect(answer.status).toBe(200);
    });

    it('refuses with its message', async () => {
      // Given
      await start({
        allowRequest: (_request, callback) => {
          callback('come back later', false);
        },
      });

      // When
      const answers = [await poll(), await upgrade()];

      // Then
      expect(answers.map(({ status }) => status)).toEqual([403, 403]);
      expect(await answers[0]?.json()).toEqual({ code: 4, message: 'come back later' });
      expect(seen).toEqual([]);
    });

    it.each(['sid=', 'sid[]=a', 'sid=&sid=a'])(
      'is asked for a new client with "%s"',
      async (sid) => {
        // Given
        await start({
          allowRequest: (_request, callback) => {
            callback(null, false);
          },
        });

        // When
        const answers = await Promise.all([
          sut.ask(`transport=polling&${sid}`),
          sut.ask(`transport=websocket&${sid}`, { headers: upgradeHeaders }),
        ]);

        // Then
        expect(answers.map(({ status }) => status)).toEqual([403, 403]);
      },
    );

    it('sees the request, once for each client', async () => {
      // Given
      const cookies: unknown[] = [];

      await start({
        allowRequest: (request, callback) => {
          cookies.push(request.headers.cookie);

          setTimeout(() => {
            callback(null, true);
          }, 1);
        },
      });

      // When
      const client = await sut.open('/', { extraHeaders: { cookie: 'session=1' } });

      expect(await client.emitWithAck('echo')).toBe(1);

      // Then
      expect(cookies).toEqual(['session=1']);
    });

    it('lets nobody in when it fails', async () => {
      // Given
      await start({
        allowRequest: () => {
          throw new TypeError('secret');
        },
      });

      // When
      const response = await poll();

      // Then
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ code: 4, message: 'Forbidden' });
    });
  });

  it.each(['polling', 'websocket'])(
    'knows a client with an empty id over %s',
    async (transport) => {
      // Given
      await start({});

      // When
      const client = await sut.open('/', { transports: [transport], query: { sid: '' } });

      // Then
      expect(await client.emitWithAck('echo')).toBe(1);
      expect(seen).toEqual(['127.0.0.1']);
    },
  );

  it('pings once, however many pongs a client makes up', async () => {
    // Given
    await start({ pingInterval: 200 });

    const client = await sut.open('/', { transports: ['websocket'] });
    let pings = 0;

    client.io.engine.on('ping', () => {
      pings += 1;
    });

    // When
    client.io.engine.transport.send(Array.from({ length: 100 }, () => ({ type: 'pong' })));

    await TestingSockets.until(() => pings > 0);

    // Others would have come before this answer
    await client.emitWithAck('echo');

    // Then
    expect(pings).toBe(1);
  });

  it.each([
    ['of a known length', 'Content-Length: 100\r\n\r\n4'],
    ['in chunks', 'Transfer-Encoding: chunked\r\n\r\n1\r\n4\r\n'],
  ])('forgets a client that leaves in the middle of a message %s', async (_kind, rest) => {
    // Given
    await start({});

    const sid = await openPolling();

    await sut.ask(`transport=polling&sid=${sid}`, { method: 'POST', body: '40' });
    await connected.promise;

    const client = await Bun.connect({
      hostname: '127.0.0.1',
      port: sut.port,
      socket: { data: (): void => undefined },
    });

    client.write(
      `POST /socket.io/?EIO=4&transport=polling&sid=${sid} HTTP/1.1\r\nHost: x\r\n${rest}`,
    );

    await Bun.sleep(20);

    // When
    client.terminate();

    // Then
    expect(await disconnected.promise).toBe('transport error');
  });

  it('logs an error of a listener that hears of a client that left', async () => {
    // Given
    const errors = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const failure = new RangeError('the listener broke');

    await start({});

    atConnection = (socket): void => {
      socket.on('disconnect', () => {
        disconnected.resolve(undefined);

        throw failure;
      });
    };

    const sid = await openPolling();

    await sut.ask(`transport=polling&sid=${sid}`, { method: 'POST', body: '40' });
    await connected.promise;

    const client = await Bun.connect({
      hostname: '127.0.0.1',
      port: sut.port,
      socket: { data: (): void => undefined },
    });

    client.write(
      `POST /socket.io/?EIO=4&transport=polling&sid=${sid} HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\n1\r\n4\r\n`,
    );

    await Bun.sleep(20);

    // When
    client.terminate();
    await disconnected.promise;
    await Bun.sleep(1);

    // Then
    expect(errors).toHaveBeenCalledWith(failure);
    errors.mockRestore();
  });

  it('writes nothing to the log when a client leaves in the middle of a message', async () => {
    // Given
    const errors = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    await start({});

    const sid = await openPolling();

    // When
    const client = await Bun.connect({
      hostname: '127.0.0.1',
      port: sut.port,
      socket: { data: (): void => undefined },
    });

    client.write(
      `POST /socket.io/?EIO=4&transport=polling&sid=${sid} HTTP/1.1\r\nHost: x\r\nContent-Length: 100\r\n\r\n4`,
    );

    await Bun.sleep(20);
    client.terminate();
    await Bun.sleep(30);

    // Then
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it.each([
    [{ allowUpgrades: false }, []],
    [{ transports: ['polling' as const] }, []],
    [{}, ['websocket']],
  ])('with %p offers the upgrades %p', async (options, upgrades) => {
    // Given
    await start(options);

    // When
    const packet = await (await poll()).text();

    // Then
    expect(JSON.parse(packet.slice(1))).toHaveProperty('upgrades', upgrades);
  });

  it('takes only the transports it is told to', async () => {
    // Given
    await start({ transports: ['websocket'] });

    // Then
    expect((await poll()).status).toBe(400);
    expect((await upgrade()).status).toBe(101);
  });

  it.each([
    ['transport=websocket', {}],
    ['transport=polling', upgradeHeaders],
    ['transport=polling', { connection: 'upgrade', upgrade: 'h2c' }],
    ['transport=carrier-pigeon', {}],
    ['', {}],
    ['transport=polling&sid=unknown', {}],
    ['transport=polling&sid=a&sid=b', {}],
  ])('refuses "%s" with the headers %p', async (query, headers) => {
    // Given
    await start({});

    // Then
    expect((await sut.ask(query, { headers })).status).toBe(400);
    expect(seen).toEqual([]);
  });

  it('keeps a client on polling without allowUpgrades', async () => {
    // Given
    await start({ allowUpgrades: false });

    // When
    const client = await sut.open();

    await Bun.sleep(30);

    // Then
    expect(client.io.engine.transport.name).toBe('polling');
    expect(await client.emitWithAck('echo')).toBe(1);

    expect((await sut.ask('transport=websocket&sid=', { headers: upgradeHeaders })).status).toBe(
      101,
    );
  });

  it('drops a client that asks twice to move to WebSocket', async () => {
    // Given
    await start({});

    const query = `EIO=4&transport=websocket&sid=${await openPolling()}`;
    const client = new WebSocket(`ws://127.0.0.1:${sut.port}/socket.io/?${query}`);
    const answers: unknown[] = [];

    client.addEventListener('message', ({ data }) => answers.push(data));

    client.addEventListener('open', () => {
      client.send('2probe');
      client.send('2probe');
    });

    // When
    const code = await new Promise((resolve) => {
      client.addEventListener('close', (event) => {
        resolve(event.code);
      });
    });

    // Then
    expect(code).toBe(1008);
    expect(answers).toEqual(['3probe']);
  });

  it('tells the size of an answer to polling, in bytes', async () => {
    // Given
    await start({});

    // When
    const sut = await poll();

    // Then
    expect(Number(sut.headers.get('content-length'))).toBe((await sut.bytes()).length);
  });

  it('takes bodies as large as maxHttpBufferSize, above the 128 MB of the server', async () => {
    // Given
    await start({ maxHttpBufferSize: 2 ** 28 });

    const query = `transport=polling&sid=${await openPolling()}`;

    // When
    const { status } = await sut.ask(query, {
      method: 'POST',
      body: `4${'x'.repeat(2 ** 27 + 10)}`,
    });

    // Then
    expect(status).toBe(200);
  });

  it('lets no cache keep the answers of polling', async () => {
    // Given
    await start({});

    // When
    const { headers } = await poll();

    // Then
    expect(headers.get('cache-control')).toBe('no-store');
  });

  it('refuses a client it does not know before the end of its body', async () => {
    // Given
    await start({});

    const endless = new ReadableStream({
      start: (controller): void => {
        controller.enqueue('4');
      },
    });

    // When
    const { status } = await sut.ask('transport=polling&sid=none', {
      method: 'POST',
      body: endless,
    });

    // Then
    expect(status).toBe(400);
  });

  it('takes no body larger than maxHttpBufferSize, also one in chunks', async () => {
    // Given
    await start({ maxHttpBufferSize: 10 });

    const query = `transport=polling&sid=${await openPolling()}`;

    // Then
    expect((await sut.ask(query, { method: 'POST', body: '4'.repeat(11) })).status).toBe(413);
    expect((await sut.ask(query, { method: 'POST', body: cut('4'.repeat(11)) })).status).toBe(413);
    expect((await sut.ask(query, { method: 'POST', body: cut('40') })).status).toBe(200);
  });

  it('drops a client whose WebSocket message is too large', async () => {
    // Given
    await start({ maxHttpBufferSize: 1000 });

    const client = await sut.open('/', { transports: ['websocket'] });

    // When
    client.emit('echo', 'a'.repeat(1001));

    // Then
    expect(await TestingSockets.once(client, 'disconnect')).toBe('transport close');
  });

  it('is no failure of its request when a client leaves later', async () => {
    // Given
    const events: string[] = [];

    await start({});

    atConnection = ({ request }): void => {
      for (const event of ['aborted', 'error', 'close']) {
        request.on(event, () => events.push(event));
      }
    };

    const client = await sut.open('/', { transports: ['websocket'] });

    // When
    client.disconnect();
    await disconnected.promise;
    await Bun.sleep(5);

    // Then
    expect(events).toEqual([]);
  });

  it('serves its usual path for an empty one, and leaves "/" to the application', async () => {
    // Given
    await start({ path: '' });

    // When
    const [polled, root] = [await poll(), await fetch(`http://127.0.0.1:${sut.port}/`)];

    // Then
    expect([polled.status, root.status]).toEqual([200, 404]);
  });

  it('gives the address behind a trusted proxy', async () => {
    // Given
    await start({}, { trustProxy: 'loopback' });

    // When
    await sut.open('/', { extraHeaders: { 'x-forwarded-for': '203.0.113.7' } });

    // Then
    expect(seen).toEqual(['203.0.113.7']);
  });

  it('leaves other paths to the routes', async () => {
    // Given
    await start({});

    // Then
    expect((await fetch(`http://127.0.0.1:${sut.port}/socket.io/other`)).status).toBe(404);
  });
});
