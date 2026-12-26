import { connect } from 'node:net';

import { WebSocketGateway } from '@nestjs/websockets';
import type { OnGatewayConnection, OnGatewayInit } from '@nestjs/websockets';

import type { Server, Socket } from 'socket.io';

import type { BunHttpRequest, BunHttpResponse } from '@nestjs-bun/platform';

import { TestingSockets } from '../src/testing/testing-sockets.ts';

interface Refusal {
  readonly code: number;
  readonly context: { readonly name?: string };
  readonly req: BunHttpRequest;
}

type Next = (error?: unknown) => void;
type Handler = (request: BunHttpRequest, response: BunHttpResponse, next: Next) => unknown;

const upgradeHeaders = {
  connection: 'Upgrade',
  upgrade: 'websocket',
  'sec-websocket-version': '13',
  'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
};

const readSid = async (response: Response): Promise<string> => {
  const { sid }: { sid: string } = JSON.parse((await response.text()).slice(1));

  return sid;
};

const openForOne = (
  request: BunHttpRequest,
  callback: (error: null, options: object) => void,
): void => {
  const isOpen = request.headers['x-open'] === '1';

  setTimeout(callback, isOpen ? 5 : 0, null, {
    origin: isOpen ? true : 'https://app.test',
    credentials: !isOpen,
  });
};

const refuse: Handler = (_request, response) => {
  response.status(401).end();
};

const fail: Handler = (_request, _response, next) => {
  next(new TypeError('secret'));
};

const refuseAll = (
  _request: BunHttpRequest,
  callback: (message: null, isAllowed: boolean) => void,
): void => {
  callback(null, false);
};

describe('The engine of BunIoAdapter', () => {
  let sut: TestingSockets;
  let users: unknown[];

  const start = async (
    use: (engine: Server['engine'], server: Server) => void,
    options: object = {},
  ): Promise<void> => {
    users = [];

    @WebSocketGateway(options)
    class UserGateway implements OnGatewayInit, OnGatewayConnection {
      public afterInit(server: Server): void {
        use(server.engine, server);
      }

      public handleConnection({ request }: Socket): void {
        users.push(Reflect.get(request, 'user'));
      }
    }

    // Upgrades by fetch() answer no ping, for which closing would wait
    sut = await TestingSockets.start({ providers: [UserGateway] }, {}, { shutdownTimeout: 50 });
  };

  const useAll = (...handlers: readonly Handler[]): Promise<void> =>
    start((engine) => {
      for (const handler of handlers) engine.use(handler);
    });

  const poll = (): Promise<Response> => sut.ask('transport=polling');

  // Joins the namespace, as a poll would wait for a message
  const sendTo = (sid: string): Promise<Response> =>
    sut.ask(`transport=polling&sid=${sid}`, { method: 'POST', body: '40' });

  const askFrom = (origin: string, open: string): Promise<Response> =>
    sut.ask('transport=polling', { headers: { origin, 'x-open': open } });

  const upgrade = (): Promise<Response> =>
    sut.ask('transport=websocket', { headers: upgradeHeaders });

  afterEach(async () => {
    await sut.close();
  });

  it.each(['polling', 'websocket'])(
    'runs middleware in order for %s, and shows the socket what it left',
    async (transport) => {
      // Given
      await useAll(
        (request, _response, next) => {
          Object.assign(request, { user: 'Ann' });
          next();
        },
        async (request, _response, next) => {
          await Bun.sleep(1);
          Object.assign(request, { user: `${String(Reflect.get(request, 'user'))} B.` });
          next();
        },
      );

      // When
      await sut.open('/', { transports: [transport] });

      // Then
      expect(users).toEqual(['Ann B.']);
    },
  );

  it.each([
    ['polling', poll, 200],
    ['WebSocket', upgrade, 101],
  ])('sends the headers of middleware on %s, also those set last', async (_name, ask, status) => {
    // Given: as "on-headers" does it for express-session
    await useAll((_request, response, next) => {
      const writeHead = response.writeHead.bind(response);
      const end = response.end.bind(response);

      const addCookie = (): void => {
        if (!response.headersSent) response.append('Set-Cookie', 'late=1');
      };

      response.setHeader('X-Early', '1');

      response.writeHead = (...head: [number]): BunHttpResponse => {
        addCookie();

        return writeHead(...head);
      };

      response.end = (...chunk: [string]): BunHttpResponse => {
        addCookie();

        return end(...chunk);
      };

      next();
    });

    // When
    const response = await ask();

    // Then
    expect(response.status).toBe(status);
    expect(response.headers.get('x-early')).toBe('1');
    expect(response.headers.getSetCookie()).toContain('late=1');
  });

  it.each([
    ['polling', poll],
    ['WebSocket', upgrade],
  ])('lets middleware answer in place of the engine on %s', async (_name, ask) => {
    // Given
    await useAll((_request, response) => {
      response.status(401).send('who?');
    });

    // When
    const response = await ask();

    // Then
    expect([response.status, await response.text()]).toEqual([401, 'who?']);
    expect(users).toEqual([]);
  });

  it.each<[string, Handler]>([
    [
      'calls next() with an error',
      (_request, _response, next): void => {
        next(new TypeError('secret'));
      },
    ],
    [
      'throws',
      (): never => {
        throw new TypeError('secret');
      },
    ],
    ['rejects', (): Promise<never> => Promise.reject(new TypeError('secret'))],
  ])('answers 400 when middleware %s, but not why', async (_name, fail) => {
    // Given
    await useAll(fail);

    // When
    const response = await poll();

    // Then
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ code: 3, message: 'Bad request' });
    expect((await upgrade()).status).toBe(400);
    expect(users).toEqual([]);
  });

  it.each<[string, (request: BunHttpRequest) => unknown]>([
    ['request.query', (request): unknown => request.query['sid']],
    ['a key of request.query', (request): unknown => 'sid' in request.query],
    [
      'request._query',
      (request): unknown => {
        const query: { sid?: unknown } = Reflect.get(request, '_query');

        return query.sid;
      },
    ],
  ])('lets nobody pass for a known client by %s', async (_name, readId) => {
    // Given
    await useAll((request, response, next) => {
      if (readId(request)) next();
      else response.status(401).end();
    });

    // When
    const queries = ['', '&sid=', '&sid=&sid=a', '&sid[a]=b', '&sid[]=b'];

    const answers = await Promise.all(
      queries.flatMap((query) => [
        sut.ask(`transport=polling${query}`),
        sut.ask(`transport=websocket${query}`, { headers: upgradeHeaders }),
      ]),
    );

    // Then
    expect(new Set(answers.map(({ status }) => status))).toEqual(new Set([401]));
    expect(users).toEqual([]);
  });

  it('tells listeners of "connection_error" whom it refuses, and why', async () => {
    // Given
    const refused: unknown[] = [];

    await start((engine) => {
      engine.use((request: BunHttpRequest, _response: unknown, next: Next) => {
        next(request.headers['x-fail'] === undefined ? undefined : new TypeError('failed'));
      });

      engine.on('connection_error', ({ code, context, req }: Refusal) => {
        refused.push([code, context.name, req.headers['x-from']]);
      });
    });

    // When
    const headers = { 'x-from': 'test' };

    await sut.ask('transport=pigeon', { headers });
    await sut.ask('transport=websocket', { headers });
    await sut.ask('transport=polling&sid=unknown', { headers });
    await sut.ask('transport=polling', { headers: { ...headers, origin: 'https://evil.test' } });
    await sut.ask('transport=polling', { headers: { ...headers, 'x-fail': '1' } });

    // Then
    expect(refused).toEqual([
      [0, undefined, 'test'],
      [3, 'TRANSPORT_HANDSHAKE_ERROR', 'test'],
      [1, undefined, 'test'],
      [4, 'ORIGIN', 'test'],
      [3, 'MIDDLEWARE_FAILURE', 'test'],
    ]);
  });

  it('takes no client once the application has closed the server', async () => {
    // Given
    let opened: Server | undefined;

    await start((_engine, server) => {
      opened = server;
    });

    // When
    await opened?.close();

    // Then
    expect((await sut.ask('transport=polling')).status).toBe(503);
  });

  it('refuses ids of the application, which it would not use', async () => {
    // Given
    let failure: unknown;

    await start((engine) => {
      try {
        Object.assign(engine, { generateId: () => 'mine' });
      } catch (error) {
        failure = error;
      }
    });

    // Then
    expect(failure).toHaveProperty('name', 'UnsupportedGatewayOptionError');
  });

  it('runs middleware for each request of a client that is known', async () => {
    // Given
    let isOpen = true;

    await useAll((_request, response, next) => {
      if (isOpen) next();
      else response.status(401).end();
    });

    const sid = await readSid(await poll());

    // When
    isOpen = false;

    const answers = await Promise.all([
      sut.ask(`transport=polling&sid=${sid}`),
      sendTo(sid),
      sut.ask(`transport=websocket&sid=${sid}`, { headers: upgradeHeaders }),
    ]);

    // Then
    expect(answers.map(({ status }) => status)).toEqual([401, 401, 401]);
    expect(users).toEqual([]);
  });

  it('ends an answer that middleware has begun before it failed', async () => {
    // Given
    await useAll((_request, response, next) => {
      response.write('part');
      next(new TypeError('secret'));
    });

    // When
    const response = await poll();

    // Then
    expect([response.status, await response.text()]).toEqual([200, 'part']);
    expect(users).toEqual([]);
  });

  it.each([
    ['polling', poll, 200],
    ['WebSocket', upgrade, 101],
  ])('takes a head that middleware wrote before next() on %s', async (_name, ask, expected) => {
    // Given
    await useAll((_request, response, next) => {
      response.writeHead(200, { 'X-Early': '1' });
      next();
    });

    // When
    const { status, headers } = await ask();

    // Then
    expect([status, headers.get('x-early')]).toEqual([expected, '1']);
  });

  describe('for a page of another origin', () => {
    const origin = 'https://app.test';
    const cors = { origin, credentials: true, exposedHeaders: ['x-a', 'x-b'] };

    it.each([
      ['answers', refuse, 401],
      ['fails', fail, 400],
    ])('lets it read what middleware %s', async (_what, handler, expected) => {
      // Given
      await start(
        (engine) => {
          engine.use(handler);
        },
        { cors },
      );

      // When
      const { status, headers } = await sut.ask('transport=polling', { headers: { origin } });

      // Then
      expect(status).toBe(expected);

      expect(Object.fromEntries(headers)).toMatchObject({
        'access-control-allow-origin': origin,
        'access-control-allow-credentials': 'true',
        'access-control-expose-headers': 'x-a,x-b',
        vary: 'Origin',
      });
    });

    it.each([
      [origin, 'true'],
      ['*', null],
    ])('keeps the origin "%s" that middleware has set', async (own, credentials) => {
      // Given
      await start(
        (engine) => {
          engine.use((_request: BunHttpRequest, response: BunHttpResponse) => {
            response.set({ 'Access-Control-Allow-Origin': own, Vary: 'Origin' });
            response.status(401).end();
          });
        },
        { cors },
      );

      // When
      const { headers } = await sut.ask('transport=polling', { headers: { origin } });

      // Then
      expect(headers.get('access-control-allow-origin')).toBe(own);
      expect(headers.get('access-control-allow-credentials')).toBe(credentials);
      expect(headers.get('vary')).toBe('Origin');
    });

    it('tells no listener of headers about a preflight or a refusal', async () => {
      // Given
      const listener = jest.fn();

      await start(
        (engine) => {
          engine.on('headers', listener);
          engine.on('initial_headers', listener);
        },
        { cors, allowRequest: refuseAll },
      );

      // When
      await sut.ask('transport=polling', { method: 'OPTIONS', headers: { origin } });
      const { status } = await poll();

      // Then
      expect(status).toBe(403);
      expect(listener).not.toHaveBeenCalled();
    });

    it('answers its preflight before middleware, which gets no cookie with it', async () => {
      // Given
      await start(
        (engine) => {
          engine.use(refuse);
        },
        { cors },
      );

      // When
      const { status, headers } = await sut.ask('transport=polling', {
        method: 'OPTIONS',
        headers: { origin, 'access-control-request-method': 'GET' },
      });

      // Then
      expect([status, headers.get('access-control-allow-origin')]).toEqual([204, origin]);
      expect(users).toEqual([]);
    });
  });

  it('tells whoever waits for the end of an answer that middleware failed', async () => {
    // Given
    const finished = jest.fn();

    await useAll(
      (_request, response, next) => {
        response.once('finish', finished);
        next();
      },
      (_request, _response, next) => {
        next(new TypeError('secret'));
      },
    );

    // When
    await poll();

    // Then
    expect(finished).toHaveBeenCalledTimes(1);
  });

  it('sends the cookies of middleware and of a listener with a handshake', async () => {
    // Given
    await start((engine) => {
      engine.use((_request: BunHttpRequest, response: BunHttpResponse, next: Next) => {
        response.setHeader('Set-Cookie', 'sess=1');
        next();
      });

      engine.on('initial_headers', (headers: Record<string, unknown>) => {
        headers['Set-Cookie'] = 'mine=1';
      });
    });

    // When
    const { headers } = await upgrade();

    // Then
    expect(headers.getSetCookie().toSorted()).toEqual(['mine=1', 'sess=1']);
  });

  it('shows listeners the headers of an answer, which they may take away', async () => {
    // Given
    const seen: unknown[] = [];

    await start(
      (engine) => {
        engine.on('headers', (headers: Record<string, unknown>) => {
          seen.push(...Object.keys(headers));
          delete headers['set-cookie'];
        });
      },
      { cookie: true },
    );

    // When
    const { headers } = await poll();

    // Then
    expect(seen).toEqual(expect.arrayContaining(['content-type', 'set-cookie']));
    expect(headers.has('set-cookie')).toBe(false);
  });

  it('does not run middleware for a page that may not connect', async () => {
    // Given
    const handler = jest.fn();

    await useAll(handler);

    // When
    const { status } = await sut.ask('transport=polling', {
      headers: { origin: 'https://evil.test' },
    });

    // Then
    expect(status).toBe(403);
    expect(handler).not.toHaveBeenCalled();
  });

  it('tells listeners of "initial_headers" and "headers", which may add their own', async () => {
    // Given
    await start((engine) => {
      engine.on('initial_headers', (headers: Record<string, unknown>) => {
        headers['x-first'] = '1';
      });

      engine.on('headers', (headers: Record<string, unknown>, request: BunHttpRequest) => {
        headers['set-cookie'] = ['a=1', `t=${String(request.query['transport'])}`];
      });
    });

    // When
    const first = await poll();
    const second = await sendTo(await readSid(first));
    const socket = await upgrade();

    // Then
    expect([first, second, socket].map(({ headers }) => headers.get('x-first'))).toEqual([
      '1',
      null,
      '1',
    ]);

    expect(second.headers.getSetCookie()).toEqual(['a=1', 't=polling']);
    expect(socket.headers.getSetCookie()).toEqual(['a=1', 't=websocket']);
  });

  it.each<[string, unknown, string]>([
    ['its defaults', true, 'io=ID; Path=/; HttpOnly; SameSite=Lax'],
    [
      'a name and seconds',
      { name: 'node', maxAge: 60, httpOnly: false, sameSite: 'strict' },
      'node=ID; Max-Age=60;',
    ],
  ])('names a client that polls in a cookie with %s', async (_what, cookie, expected) => {
    // Given
    await start(() => undefined, { cookie });

    // When
    const first = await poll();
    const id = await readSid(first.clone());
    const second = await sendTo(id);

    // Then
    expect(first.headers.getSetCookie()).toHaveLength(1);
    expect(first.headers.get('set-cookie')).toStartWith(expected.replace('ID', id));
    expect(second.headers.has('set-cookie')).toBe(false);
    expect((await upgrade()).headers.has('set-cookie')).toBe(false);
  });

  it('asks a cors function for each request', async () => {
    // Given
    await start(() => undefined, { cors: openForOne });

    // When
    const answers = await Promise.all([
      askFrom('https://other.test', '1'),
      askFrom('https://app.test', '0'),
      askFrom('https://other.test', '0'),
    ]);

    // Then
    expect(
      answers.map(({ status, headers }) => [
        status,
        headers.get('access-control-allow-origin'),
        headers.get('access-control-allow-credentials'),
      ]),
    ).toEqual([
      [200, 'https://other.test', null],
      [200, 'https://app.test', 'true'],
      [403, null, null],
    ]);
  });

  it('compresses large messages only, for a client that can', async () => {
    // Given
    await start(() => undefined, { perMessageDeflate: { threshold: 1000 } });

    const extension = 'permessage-deflate; client_max_window_bits';

    // When
    const plain = await upgrade();

    const compressed = await sut.ask('transport=websocket', {
      headers: { ...upgradeHeaders, 'sec-websocket-extensions': extension },
    });

    // Then
    expect(plain.headers.has('sec-websocket-extensions')).toBe(false);
    expect(compressed.headers.get('sec-websocket-extensions')).toContain('permessage-deflate');
  });

  it.each([
    [undefined, 5000],
    [{ threshold: 6000 }, 5000],
    [{ threshold: 1000 }, 0],
  ])(
    'with perMessageDeflate %j sends 5000 letters in more than %d bytes',
    async (option, least) => {
      // Given
      await start(
        (engine) => {
          engine.on('connection', (socket: { write(data: string): void }) => {
            socket.write('a'.repeat(5000));
            socket.write('end');
          });
        },
        { perMessageDeflate: option },
      );

      const socket = connect(sut.port, '127.0.0.1');
      let received = '';

      socket.setEncoding('latin1').on('data', (chunk: string) => {
        received += chunk;
      });

      // When
      socket.write(
        'GET /socket.io/?EIO=4&transport=websocket HTTP/1.1\r\nHost: h.test\r\nUpgrade: websocket\r\n' +
          'Connection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n' +
          'Sec-WebSocket-Extensions: permessage-deflate\r\n\r\n',
      );

      // Too short to be compressed
      await TestingSockets.until(() => received.includes('4end'));
      socket.destroy();

      // Then
      expect(received.length).toBeGreaterThan(Math.max(least, 100));
      expect(received.length > 5000).toBe(least === 5000);
    },
  );
});
