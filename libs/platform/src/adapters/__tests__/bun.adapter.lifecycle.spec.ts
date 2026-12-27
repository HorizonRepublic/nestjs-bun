import { HttpStatus, Logger } from '@nestjs/common';

import { UnsupportedFeatureError } from '../../errors/unsupported-feature.error.ts';
import { Loopback } from '../../testing/loopback.ts';
import { RawHttp } from '../../testing/raw-http.ts';
import type { RouteHandler } from '../../types/route.ts';
import type { BunHttpResponse } from '../bun-http-response.ts';
import { BunAdapter } from '../bun.adapter.ts';
import { ClientConnection } from '../client-connection.ts';
import { TimeLimits } from '../utils/time-limits.ts';

// Keeps the connection alive after the answer, unlike RawHttp.send()
const connect = async (
  port: number,
  text: string,
): Promise<{ closed: Promise<string>; socket: Bun.Socket }> => {
  const closed = Promise.withResolvers<string>();
  let received = '';

  const socket = await Bun.connect({
    hostname: Loopback.host,
    port,
    socket: {
      open: (opened): void => {
        opened.write(text);
      },
      data: (_socket, chunk): void => {
        received += chunk.toString();
      },
      close: (): void => {
        closed.resolve(received);
      },
    },
  });

  return { closed: closed.promise, socket };
};

describe('BunAdapter lifecycle', () => {
  let sut: BunAdapter;

  const listen = async (handler: RouteHandler, options = {}): Promise<string> => {
    sut.initHttpServer(options);
    sut.get('/', handler);
    await Loopback.listen(sut.getHttpServer());

    return Loopback.buildOrigin(sut.getHttpServer());
  };

  beforeEach(() => {
    sut = new BunAdapter();
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await sut.close();
  });

  it('answers as soon as the handler sends, not when it returns', async () => {
    // Given
    const work = Promise.withResolvers<void>();

    const origin = await listen(async (_request, response) => {
      response.send('sent');
      await work.promise;
    });

    // When: the handler is still at work
    const response = await fetch(origin);

    // Then
    expect(await response.text()).toBe('sent');
    work.resolve();
  });

  it.each([
    ['at once', null],
    ['after a microtask', (): Promise<void> => Promise.resolve()],
    ['after a timer', (): Promise<void> => Bun.sleep(5)],
  ])('keeps the request readable for a handler that answered %s', async (_name, wait) => {
    // Given
    const seen = Promise.withResolvers<unknown[]>();

    const origin = await listen(async (request, response) => {
      if (wait !== null) await wait();

      response.send('sent');
      await Bun.sleep(20);
      seen.resolve([request.url, request.headers['x-id']]);
    });

    // When
    await fetch(`${origin}/?a=1`, { headers: { 'x-id': '7' } });

    // Then
    expect(await seen.promise).toEqual(['/?a=1', '7']);
  });

  // In real time, as only Bun knows when it cuts a connection: it looks every four seconds
  it('gives handlers all the time they need, but not silent clients', async () => {
    // Given
    await listen(async (_request, response) => {
      await Bun.sleep(9000);
      response.send('late');
    });

    // Also while it runs, as Node allows
    Object.assign(sut.getHttpServer(), { keepAliveTimeout: 1000, requestTimeout: 1000 });

    sut.post('/', (request) => request.webRequest.text());

    sut.get('/fast', (_request, response) => {
      response.send('fast');
    });

    const port = Loopback.readPort(sut.getHttpServer());

    // When: each ends once the server closes the connection
    const silent = await connect(port, 'GET /fast HTTP/1.1\r\nHost: h.test\r\n\r\n');

    const [late, stalledBody, fast] = await Promise.all([
      RawHttp.send(port, 'GET / HTTP/1.1\r\nHost: h.test'),
      RawHttp.send(port, 'POST / HTTP/1.1\r\nHost: h.test\r\nContent-Length: 9'),
      silent.closed,
    ]);

    // Then
    expect(RawHttp.readBody(late)).toBe('late');
    expect(stalledBody).toBe('');
    expect(RawHttp.readBody(fast)).toBe('fast');
  }, 20_000);

  it.each<[string, string, string]>([
    ['cuts an answer that never comes', '/?never', 'cut'],
    ['leaves one whose parts keep coming', '/?parts', 'abcdef'],
    ['leaves a request that has lifted it', '/?lifted', 'late'],
  ])('%s, by setTimeout() of the server', async (_what, path, expected) => {
    // Given
    const origin = await listen(async (request, response) => {
      if (request.url === '/?never') return;

      if (request.url === '/?lifted') {
        response.setTimeout(0);
        await Bun.sleep(400);
        response.send('late');

        return;
      }

      for (const part of 'abcdef') {
        response.write(part);
        // oxlint-disable-next-line no-await-in-loop -- one part after the other
        await Bun.sleep(60);
      }

      response.end();
    });

    sut.getHttpServer().setTimeout(200);

    // When
    const answer = await fetch(`${origin}${path}`)
      .then((response) => response.text())
      .catch(() => 'cut');

    // Then
    expect(answer).toBe(expected);
  });

  it.each([
    ['/', 413],

    // Without Nest nobody makes a 400 of it
    ['/%zz', 500],
  ])(
    'refuses the body to %s of a slow client whatever setTimeout() of the server',
    async (path, status) => {
      // Given
      sut.initHttpServer({});
      sut.registerParserMiddleware('', false);
      sut.post('/', () => undefined);

      await Loopback.listen(sut.getHttpServer());
      sut.getHttpServer().setTimeout(250);

      const { closed, socket } = await connect(
        Loopback.readPort(sut.getHttpServer()),
        `POST ${path} HTTP/1.1\r\nHost: h.test\r\nConnection: close\r\n` +
          `Content-Type: application/json\r\nContent-Length: ${6 * 2 ** 15}\r\n\r\n`,
      );

      // When
      for (let count = 0; count < 6; count++) {
        // oxlint-disable-next-line no-await-in-loop -- one part after the other
        await Bun.sleep(50);
        socket.write('a'.repeat(2 ** 15));
      }

      // Then
      expect(await closed).toStartWith(`HTTP/1.1 ${status}`);
    },
  );

  it('cuts a client that stops in the middle of a body that a parser reads', async () => {
    // Given
    sut.initHttpServer({});
    sut.registerParserMiddleware('', false);

    sut.post('/', (request, response) => {
      response.send(request.body);
    });

    await Loopback.listen(sut.getHttpServer());

    const seen: string[] = [];

    sut.getHttpServer().setTimeout(50, (socket) => {
      seen.push('late');
      socket.write('HTTP/1.1 408 Request Timeout\r\n\r\n');
    });

    // When
    const { closed } = await connect(
      Loopback.readPort(sut.getHttpServer()),
      'POST / HTTP/1.1\r\nHost: h.test\r\n' +
        'Content-Type: application/json\r\nContent-Length: 7\r\n\r\n{"a',
    );

    // Then
    expect(await closed).toBe('');
    expect(seen).toEqual(['late']);
  });

  it('tells listeners of "timeout" on the server of a limit that only the request has', async () => {
    // Given
    const origin = await listen((_request, response) => {
      response.setTimeout(20);
    });

    const seen: unknown[] = [];

    sut.getHttpServer().on('timeout', (socket: ClientConnection) => {
      seen.push(socket);
      socket.end();
    });

    // When
    const answer = await fetch(origin).catch(() => 'cut');

    // Then
    expect(answer).toBe('cut');
    expect(seen).toEqual([expect.any(ClientConnection)]);
  });

  it('ends a socket only once the answer is out', async () => {
    // Given
    const origin = await listen((request, response) => {
      for (let count = 0; count < 64; count++) response.write('a'.repeat(2 ** 16));
      response.end();
      request.socket.end();
    });

    // When
    const answer = await fetch(origin);

    await Bun.sleep(100);

    // Then
    expect((await answer.text()).length).toBe(2 ** 22);
  });

  it('counts each part of a body that a parser reads for setTimeout() of the server', async () => {
    // Given
    sut.initHttpServer({});
    sut.registerParserMiddleware('', false);

    sut.post('/', (request, response) => {
      response.send(request.body);
    });

    await Loopback.listen(sut.getHttpServer());
    sut.getHttpServer().setTimeout(400); // all parts take longer, one far shorter

    const { closed, socket } = await connect(
      Loopback.readPort(sut.getHttpServer()),
      'POST / HTTP/1.1\r\nHost: h.test\r\nConnection: close\r\n' +
        'Content-Type: application/json\r\nContent-Length: 7\r\n\r\n',
    );

    // When
    for (const part of '{"a":1}') {
      // oxlint-disable-next-line no-await-in-loop -- one part after the other
      await Bun.sleep(80);
      socket.write(part);
    }

    // Then
    expect(RawHttp.readBody(await closed)).toBe('{"a":1}');
  });

  it('cuts no client that goes on taking what was written at once', async () => {
    // Given
    const part = 'a'.repeat(2 ** 16);

    const origin = await listen((_request, response) => {
      for (let count = 0; count < 320; count++) response.write(part);
      response.end();
    });

    sut.getHttpServer().setTimeout(1000);

    // When
    const reader = (await fetch(origin)).body?.getReader();
    let size = 0;

    for (;;) {
      // oxlint-disable-next-line no-await-in-loop -- one part after the other
      const next = await reader?.read();

      if (next?.value === undefined) break;

      size += next.value.length;
      // oxlint-disable-next-line no-await-in-loop -- a client that reads slowly
      await Bun.sleep(next.value.length / 2 ** 14);
    }

    // Then
    expect(size).toBe(320 * 2 ** 16);
  }, 20_000);

  it('tells the callbacks of the request, then all of the server, whose socket may be ended', async () => {
    // Given
    const seen: string[] = [];

    const origin = await listen((_request, response) => {
      response.setTimeout(20, () => seen.push('response'));
    });

    sut
      .getHttpServer()
      .setTimeout(5000, () => seen.push('first'))
      .setTimeout(5000, (socket) => {
        seen.push('second');
        socket.end('HTTP/1.1 408 Request Timeout\r\n\r\n');
      });

    // When
    const answer = await fetch(origin).catch(() => 'cut');

    // Then
    expect(answer).toBe('cut');
    expect(seen).toEqual(['response', 'first', 'second']);
  });

  it('gives the socket also for a response that shows another, as with Express', async () => {
    // Given
    const origin = await listen((_request, response) => {
      Object.defineProperty(response, 'socket', { value: null });
    });

    const sockets: unknown[] = [];

    sut.getHttpServer().setTimeout(20, (socket) => {
      sockets.push(socket);
      socket.destroy();
    });

    // When
    const answer = await fetch(origin).catch(() => 'cut');

    // Then
    expect(answer).toBe('cut');
    expect(sockets).toEqual([expect.any(ClientConnection)]);
  });

  it('gives the callback of setTimeout() the socket, and leaves the answer to it', async () => {
    // Given
    const waiting: BunHttpResponse[] = [];
    const sockets: unknown[] = [];

    const origin = await listen((_request, response) => {
      waiting.push(response);
    });

    sut.getHttpServer().setTimeout(20, (socket) => {
      sockets.push(socket);
      waiting[0]?.status(503).send('too slow');
    });

    // When
    const answer = await fetch(origin);

    // Then
    expect([answer.status, await answer.text()]).toEqual([503, 'too slow']);
    expect(sockets).toEqual([expect.objectContaining({ remoteAddress: Loopback.host })]);
  });

  it('answers the running requests before it closes, and takes no new ones', async () => {
    // Given
    const started = Promise.withResolvers<void>();
    let isDone = false;

    const origin = await listen(async (_request, response) => {
      started.resolve();
      await Bun.sleep(100);
      isDone = true;
      response.send('done');
    });

    const pending = fetch(origin);

    await started.promise;

    // When: a second close() waits as well
    const closing = Promise.all([sut.close(), sut.close()]);
    const refused = fetch(origin).catch((error: unknown) => error);

    // Then
    expect(await refused).toBeInstanceOf(Error);
    expect(isDone).toBe(false);
    await Loopback.close(sut.getHttpServer());
    expect(isDone).toBe(true);
    await closing;
    expect(await (await pending).text()).toBe('done');
  });

  // It takes less than the idle limit, which stop() alone would sit out
  it('closes without waiting for a client that is half way through a request', async () => {
    // Given
    await listen((_request, response) => {
      response.end();
    });

    const client = await connect(Loopback.readPort(sut.getHttpServer()), 'GET / HT');

    // Until the server has the connection
    await Bun.sleep(50);

    // When
    await sut.close();

    // Then
    expect(await client.closed).toBe('');
  });

  it('drops a client that does not read its answer once shutdownTimeout is over', async () => {
    // Given
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const started = Promise.withResolvers<void>();
    const answer = new Uint8Array(16 * 1024 * 1024);

    sut = new BunAdapter({ shutdownTimeout: 200 });

    await listen((_request, response) => {
      response.send(answer);
      started.resolve();
    });

    const client = await Bun.connect({
      hostname: Loopback.host,
      port: Loopback.readPort(sut.getHttpServer()),
      socket: {
        open: (socket): void => {
          socket.pause();
          socket.write('GET / HTTP/1.1\r\nHost: h.test\r\n\r\n');
        },
        data: (): void => {},
      },
    });

    await started.promise;

    // When
    const start = performance.now();

    await sut.close();

    const elapsed = performance.now() - start;

    client.terminate();

    // Then: neither at once nor at the idle limit
    expect(elapsed).toBeGreaterThanOrEqual(200);
    expect(elapsed).toBeLessThan(2000);
    expect(warn).toHaveBeenCalledWith('Requests dropped after shutdownTimeout: 1');
  });

  it('waits for the requests to end with an infinite shutdownTimeout', async () => {
    // Given
    const started = Promise.withResolvers<void>();

    sut = new BunAdapter({ shutdownTimeout: Number.POSITIVE_INFINITY });

    const origin = await listen(async (_request, response) => {
      started.resolve();
      await Bun.sleep(100);
      response.send('done');
    });

    const pending = fetch(origin);

    await started.promise;

    // When
    await sut.close();

    // Then
    expect(await (await pending).text()).toBe('done');
  });

  it.each([
    ['forceCloseConnections', {}, { forceCloseConnections: true }],
    ['a shutdownTimeout of 0', { shutdownTimeout: 0 }, {}],
  ])('drops the running requests at once with %s', async (_name, adapterOptions, appOptions) => {
    // Given
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});

    sut = new BunAdapter(adapterOptions);

    const started = Promise.withResolvers<void>();

    const origin = await listen(() => {
      started.resolve();
    }, appOptions);

    const failure = fetch(origin).catch((error: unknown) => error);

    await started.promise;

    // When
    await sut.close();

    // Then
    expect(await failure).toBeInstanceOf(Error);
    expect(warn).not.toHaveBeenCalled();
  });

  it('logs an error handler that fails and answers 500 without its message', async () => {
    // Given
    const failure = new TypeError('broken filter');
    const log = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => {});

    sut.setErrorHandler(() => Promise.reject(failure));

    const origin = await listen(() => {
      throw new RangeError('boom');
    });

    // When
    const response = await fetch(origin);

    // Then
    expect(response.status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(await response.text()).toBe('Internal Server Error');
    expect(log).toHaveBeenCalledWith(failure.stack);
  });

  it('reports the address the socket is bound to', async () => {
    // Given
    sut.initHttpServer({});

    // When: no hostname, so Bun listens on every interface
    await new Promise<void>((resolve) => {
      sut.listen(0, () => {
        resolve();
      });
    });

    // Then
    expect(sut.getHttpServer().address()).toMatchObject({ address: '::', family: 'IPv6' });
  });

  it('calls back when it is given a backlog as well', async () => {
    // Given
    sut.initHttpServer({});

    // When
    await new Promise<void>((resolve) => {
      sut.listen(0, Loopback.host, 511, () => {
        resolve();
      });
    });

    // Then
    expect(sut.getHttpServer().address()).toMatchObject({ address: Loopback.host });
  });

  it('listens on any free port when it is given none', async () => {
    // Given
    sut.initHttpServer({});

    // When: PORT is not set
    await new Promise<void>((resolve) => {
      sut.listen(undefined, Loopback.host, resolve);
    });

    // Then
    expect(Loopback.readPort(sut.getHttpServer())).toBeGreaterThan(0);
  });

  it('tells request.socket listeners that the client has left', async () => {
    // Given
    const started = Promise.withResolvers<void>();
    const left = Promise.withResolvers<boolean>();
    const removed = jest.fn();
    let wasDestroyed = true;

    const origin = await listen((request) => {
      wasDestroyed = request.socket.destroyed;
      request.socket.once('close', removed);
      request.socket.removeListener('close', removed);

      request.socket.once('close', () => {
        left.resolve(request.socket.destroyed);
      });

      started.resolve();
    });

    const client = new AbortController();
    const failure = fetch(origin, { signal: client.signal }).catch((error: unknown) => error);

    await started.promise;

    // When
    client.abort();

    // Then
    expect(wasDestroyed).toBe(false);
    expect(await left.promise).toBe(true);
    expect(removed).not.toHaveBeenCalled();
    expect(await failure).toBeInstanceOf(Error);
  });

  it('refuses request.socket events it cannot give', async () => {
    // Given
    const thrown = Promise.withResolvers<unknown>();

    const origin = await listen((request, response) => {
      try {
        request.socket.once('data', () => {});
      } catch (error) {
        thrown.resolve(error);
      }

      response.end();
    });

    // When
    await fetch(origin);

    // Then
    expect(await thrown.promise).toBeInstanceOf(UnsupportedFeatureError);
  });

  it('closes at last without any limit, although a connection never sends a request', async () => {
    // Given
    const { longestTakeMs } = TimeLimits;

    sut = new BunAdapter({ idleTimeout: 0, shutdownTimeout: Infinity });

    const origin = await listen((_request, response) => {
      response.write(Buffer.alloc(100_000));
      response.end();
    });

    await (await fetch(origin)).bytes();

    // A part of a request, as Linux tells nobody of a connection that has sent nothing
    const silent = await connect(Loopback.readPort(sut.getHttpServer()), 'GET / HT');

    Reflect.set(TimeLimits, 'longestTakeMs', 50);

    // When
    await sut.close();
    Reflect.set(TimeLimits, 'longestTakeMs', longestTakeMs);

    // Then
    expect(await silent.closed).toBe('');
  });
});
