import { connect } from 'node:net';

import { WebSocketGateway } from '@nestjs/websockets';
import type { OnGatewayConnection, OnGatewayInit } from '@nestjs/websockets';

import type { Server, Socket } from 'socket.io';

import type { BunHttpRequest, BunHttpResponse } from '@nestjs-bun/platform';

import { TestingSockets } from '../src/testing/testing-sockets.ts';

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

describe('The engine of BunIoAdapter', () => {
  let sut: TestingSockets;
  let users: unknown[];

  const start = async (
    use: (engine: Server['engine']) => void,
    options: object = {},
  ): Promise<void> => {
    users = [];

    @WebSocketGateway(options)
    class UserGateway implements OnGatewayInit, OnGatewayConnection {
      public afterInit(server: Server): void {
        use(server.engine);
      }

      public handleConnection({ request }: Socket): void {
        users.push(Reflect.get(request, 'user'));
      }
    }

    sut = await TestingSockets.start({ providers: [UserGateway] });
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
          });
        },
        { perMessageDeflate: option },
      );

      const socket = connect(sut.port, '127.0.0.1');
      let received = 0;

      socket.on('data', (chunk) => {
        received += chunk.length;
      });

      // When
      socket.write(
        'GET /socket.io/?EIO=4&transport=websocket HTTP/1.1\r\nHost: h.test\r\nUpgrade: websocket\r\n' +
          'Connection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n' +
          'Sec-WebSocket-Extensions: permessage-deflate\r\n\r\n',
      );

      await Bun.sleep(50);
      socket.destroy();

      // Then
      expect(received).toBeGreaterThan(Math.max(least, 100));
      expect(received > 5000).toBe(least === 5000);
    },
  );
});
