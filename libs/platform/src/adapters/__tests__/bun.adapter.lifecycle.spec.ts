import { HttpStatus, Logger } from '@nestjs/common';
import { SSE_METADATA } from '@nestjs/common/internal';

import { UnsupportedFeatureError } from '../../errors/unsupported-feature.error.ts';
import { Loopback } from '../../testing/loopback.ts';
import { RawHttp } from '../../testing/raw-http.ts';
import type { RouteHandler } from '../../types/route.ts';
import { BunHttpServer } from '../bun-http-server.ts';
import { BunAdapter } from '../bun.adapter.ts';

// Keeps the connection alive after the answer, unlike RawHttp.send()
const connect = async (port: number, text: string): Promise<{ closed: Promise<string> }> => {
  const closed = Promise.withResolvers<string>();
  let received = '';

  await Bun.connect({
    hostname: Loopback.host,
    port,
    socket: {
      open: (socket): void => {
        socket.write(text);
      },
      data: (_socket, chunk): void => {
        received += chunk.toString();
      },
      close: (): void => {
        closed.resolve(received);
      },
    },
  });

  return { closed: closed.promise };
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
    const { idleTimeout, bodyTimeout } = BunHttpServer;

    Object.assign(BunHttpServer, { idleTimeout: 1, bodyTimeout: 1 });

    try {
      await listen(async (_request, response) => {
        await Bun.sleep(9000);
        response.send('late');
      });

      sut.post('/', (request) => request.webRequest.text());

      sut.get('/fast', (_request, response) => {
        response.send('fast');
      });

      const port = sut.getHttpServer().address()?.port ?? 0;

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
    } finally {
      Object.assign(BunHttpServer, { idleTimeout, bodyTimeout });
    }
  }, 20_000);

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

    const client = await connect(sut.getHttpServer().address()?.port ?? 0, 'GET / HT');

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
      response.sendBytes(answer);
      started.resolve();
    });

    const client = await Bun.connect({
      hostname: Loopback.host,
      port: sut.getHttpServer().address()?.port ?? 0,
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
      response.sendText('done');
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

  it('logs an error handler that fails and answers 500 without a body', async () => {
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
    expect(await response.text()).toBe('');
    expect(log).toHaveBeenCalledWith(failure);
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
    expect(sut.getHttpServer().address()?.port).toBeGreaterThan(0);
  });

  it('refuses to listen on a Unix socket', async () => {
    // Given
    const failure = Promise.withResolvers<unknown>();

    sut.initHttpServer({});
    sut.getHttpServer().once('error', failure.resolve);

    // When
    sut.listen('/tmp/app.sock');

    // Then
    expect(await failure.promise).toBeInstanceOf(UnsupportedFeatureError);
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

  it('refuses server-sent events when the route is registered', () => {
    // Given
    const handler: RouteHandler = jest.fn();

    sut.initHttpServer({});
    Reflect.defineMetadata(SSE_METADATA, true, handler);

    // When / Then
    expect(() => {
      sut.get('/events', handler);
    }).toThrow(UnsupportedFeatureError);
  });

  it('refuses return503OnClosing', () => {
    expect(() => {
      sut.initHttpServer({ return503OnClosing: true });
    }).toThrow(UnsupportedFeatureError);

    sut.initHttpServer({});
  });
});
