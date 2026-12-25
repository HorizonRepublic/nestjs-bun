import { connect } from 'node:net';

import { All, Controller, Get, HttpStatus, Logger, Module, Req } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import request from 'supertest';

import { BunAdapter } from '../src/adapters/bun.adapter.ts';
import type { BunHttpRequest, BunHttpResponse, NestBunApplication } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';
import { RawHttp } from '../src/testing/raw-http.ts';
import type { NextFunction } from '../src/types/route.ts';

const handled = jest.fn();

@Controller()
class ItemsController {
  @Get('items')
  public list(): object {
    handled();

    return { items: [] };
  }

  @Get('seen')
  public see(@Req() incoming: BunHttpRequest): object {
    return { originalUrl: incoming.originalUrl, headers: incoming.headers };
  }

  @All('any')
  public take(@Req() incoming: BunHttpRequest): string {
    return incoming.method;
  }
}

const askForKey = (
  incoming: BunHttpRequest,
  response: BunHttpResponse,
  next: NextFunction,
): void => {
  if (incoming.headers['x-key'] === undefined) response.status(HttpStatus.UNAUTHORIZED).end();
  else next();
};

const sendId = (incoming: BunHttpRequest, response: BunHttpResponse): void => {
  response.send(incoming.params['id']);
};

@Module({ controllers: [ItemsController] })
class ItemsModule {}

describe('What Node code expects of BunAdapter', () => {
  let adapter: BunAdapter;
  let app: NestBunApplication;

  beforeEach(async () => {
    handled.mockReset();
    adapter = new BunAdapter();
    app = await NestFactory.create<NestBunApplication>(ItemsModule, adapter, { logger: false });
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await app.close();
  });

  const read = async (path: string): Promise<request.Response> => {
    await app.init();

    return request(app.getHttpServer()).get(path);
  };

  it.each([
    ['without other headers', false],
    ['with some', true],
  ])('names the type of JSON as Node does, %s', async (_when, hasHeaders) => {
    // Given
    app.use((_incoming: unknown, response: BunHttpResponse, next: NextFunction) => {
      if (hasHeaders) response.set('x-a', '1');

      next();
    });

    // When
    const { headers } = await read('/items');

    // Then
    expect(headers).toHaveProperty('content-type', 'application/json; charset=utf-8');
  });

  it('leaves no JSON type to the error of a value that cannot be sent', async () => {
    // Given
    const loop: Record<string, unknown> = {};

    loop['loop'] = loop;

    app.use((_incoming: unknown, response: BunHttpResponse) => {
      response.set('x-a', '1');

      try {
        response.json(loop);
      } catch {
        response.send('failed');
      }
    });

    // When
    const { headers } = await read('/items');

    // Then
    expect(headers).toHaveProperty('content-type', 'text/plain; charset=utf-8');
  });

  it('keeps what one JSON answer is told out of the next', async () => {
    // Given: a listener that comes too late to change anything
    const refused: string[] = [];

    app.use('/items', (_incoming: unknown, response: BunHttpResponse, next: NextFunction) => {
      response.on('finish', () => {
        try {
          response.setHeader('x-late', '1');
        } catch (error) {
          refused.push(String(error));
        }
      });

      next();
    });

    await read('/items');

    // When
    const { headers } = await read('/seen');

    // Then
    expect(refused).toEqual([expect.stringContaining('already sent')]);
    expect(headers).not.toHaveProperty('x-late');
  });

  it('refuses a header without a value', async () => {
    // Given
    app.use((_incoming: unknown, response: BunHttpResponse) => {
      // @ts-expect-error -- as JavaScript allows
      response.setHeader('x-a', undefined);
    });

    // When
    const { status } = await read('/items');

    // Then
    expect(status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
  });

  it('lets middleware write originalUrl and headers, and still finds the route', async () => {
    // Given
    app.use((incoming: BunHttpRequest, _response: unknown, next: NextFunction) => {
      incoming.originalUrl = '/elsewhere';
      incoming.headers = { 'x-only': '1' };
      next();
    });

    // When
    const { body } = await read('/seen');

    // Then
    expect(body).toEqual({ originalUrl: '/elsewhere', headers: { 'x-only': '1' } });
  });

  it('tells the address of the client on the socket, also after the answer', async () => {
    // Given
    const seen: unknown[] = [];
    const isFinished = Promise.withResolvers<void>();

    app.use((incoming: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
      const { socket, connection } = incoming;

      seen.push(socket === connection, socket.remoteAddress, socket.remoteFamily, socket.encrypted);

      response.on('finish', () => {
        setTimeout(() => {
          seen.push(socket.remoteAddress, typeof socket.remotePort);
          isFinished.resolve();
        }, 5);
      });

      next();
    });

    await app.listen(0, Loopback.host);

    // When
    await fetch(`${await app.getUrl()}/items`);
    await isFinished.promise;

    // Then
    expect(seen).toEqual([true, Loopback.host, 'IPv4', undefined, Loopback.host, 'number']);
  });

  it.each(['TRACE', 'PURGE', 'M-SEARCH', 'REPORT'])('runs @All() for %s', async (method) => {
    // Given
    await app.listen(0, Loopback.host);

    const port = Number(new URL(await app.getUrl()).port);

    // When
    const sut = await RawHttp.send(port, `${method} /any HTTP/1.1\r\nHost: x`);

    // Then
    expect(RawHttp.readBody(sut)).toBe(method);
  });

  it('runs every handler a route is given, as next() calls them', async () => {
    // Given
    adapter.get('/files/:id', [askForKey, sendId]);

    // When
    const refused = await read('/files/7');
    const taken = await request(app.getHttpServer()).get('/files/7').set('x-key', '1');

    // Then
    expect(refused.status).toBe(HttpStatus.UNAUTHORIZED);
    expect(taken.text).toBe('7');
  });

  it('gives integrations an instance to call use() and get() on', async () => {
    // Given
    const instance: BunAdapter = app.getHttpAdapter().getInstance();

    instance.get('/direct', (_incoming, response) => {
      response.send('direct');
    });

    // When
    const { text } = await read('/direct');

    // Then
    expect(text).toBe('direct');
  });

  describe('the hooks of instrumentation tools', () => {
    it('run before a request goes on, and after its answer', async () => {
      // Given
      const seen: string[] = [];

      adapter.setOnRequestHook((incoming, _response, done) => {
        seen.push(`request ${incoming.url} ${handled.mock.calls.length}`);
        setTimeout(done, 1);
      });

      adapter.setOnResponseHook((_incoming, response) => {
        seen.push(`response ${response.statusCode} ${handled.mock.calls.length}`);
      });

      // When
      await read('/items');
      await Bun.sleep(1);

      // Then
      expect(seen).toEqual(['request /items 0', 'response 200 1']);
    });

    it.each<[string, Parameters<BunAdapter['setOnRequestHook']>[0]]>([
      [
        'passes an error on',
        (_incoming, _response, done): void => {
          done(new RangeError('no'));
        },
      ],
      [
        'throws',
        (): never => {
          throw new RangeError('no');
        },
      ],
      ['rejects', (): Promise<never> => Promise.reject(new RangeError('no'))],
    ])('end a request whose hook %s, before its route runs', async (_how, hook) => {
      // Given
      adapter.setOnRequestHook(hook);

      // When
      const { status } = await read('/items');

      // Then
      expect(status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
      expect(handled).not.toHaveBeenCalled();
    });

    it('keep the middleware of a route they send a request to', async () => {
      // Given
      app.use('/items', (_incoming: unknown, response: BunHttpResponse) => {
        response.status(HttpStatus.UNAUTHORIZED).end();
      });

      adapter.setOnRequestHook((incoming, _response, done) => {
        incoming.url = '/items';
        done();
      });

      // When
      const { status } = await read('/seen');

      // Then
      expect(status).toBe(HttpStatus.UNAUTHORIZED);
      expect(handled).not.toHaveBeenCalled();
    });

    it('decide with the new URL what a middleware excludes', async () => {
      // Given
      const seen = jest.fn();

      adapter.setOnRequestHook((incoming, _response, done) => {
        incoming.url = '/items';
        done();
      });

      app.use((incoming: BunHttpRequest, _response: unknown, next: () => void) => {
        incoming.url = '/items?changed';
        seen(incoming.originalUrl, adapter.getRequestUrl(incoming));
        next();
      });

      // When
      await read('/seen');

      // Then
      expect(seen).toHaveBeenCalledWith('/items', '/items');
    });

    it('send a request to another route also without middleware', async () => {
      // Given
      adapter.setOnRequestHook((incoming, _response, done) => {
        incoming.url = '/items';
        done();
      });

      // When
      const { body } = await read('/seen');

      // Then
      expect(body).toEqual({ items: [] });
    });

    it('get a 400 for a URL that cannot be decoded, as on Node', async () => {
      // Given
      adapter.setOnRequestHook((incoming, _response, done) => {
        incoming.url = '/none/%/x';
        done();
      });

      app.useSecurityHeaders();

      // When
      const { status, headers } = await read('/seen');

      // Then
      expect(status).toBe(HttpStatus.BAD_REQUEST);
      expect(headers).toHaveProperty('x-content-type-options', 'nosniff');
    });

    it('keep the rest of the routes of the new URL for next()', async () => {
      // Given
      adapter.get('/new/:id', (_incoming, _response, next) => {
        next();
      });

      adapter.get('/new/{*path}', (_incoming, response) => {
        response.send('second');
      });

      adapter.setOnRequestHook((incoming, _response, done) => {
        incoming.url = '/new/1';
        done();
      });

      // When
      const { text } = await read('/seen');

      // Then
      expect(text).toBe('second');
    });

    // In real time, as only Bun knows when it cuts a connection: it looks every four seconds
    it('have the time they need, and leave no connection without a limit', async () => {
      // Given
      app.getHttpServer().keepAliveTimeout = 1000;

      adapter.setOnRequestHook((incoming, response, done) => {
        if (incoming.url === '/slow') {
          setTimeout(done, 6000);
        } else {
          response.end('hook');
          done();
        }
      });

      await app.listen(0, Loopback.host);

      const port = Number(new URL(await app.getUrl()).port);
      const isClosed = Promise.withResolvers<void>();
      const client = connect(port, Loopback.host);

      client.on('close', isClosed.resolve).resume();
      client.write('GET /quick HTTP/1.1\r\nHost: x\r\n\r\n');

      // When
      const slow = await RawHttp.send(port, 'GET /slow HTTP/1.1\r\nHost: x');

      await isClosed.promise;

      // Then
      expect(RawHttp.readStatus(slow)).toBe(HttpStatus.NOT_FOUND);
    }, 20_000);

    it('log what fails after the answer', async () => {
      // Given
      const errors = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

      adapter.setOnResponseHook(() => Promise.reject(new RangeError('no')));

      // When
      const { status } = await read('/items');

      await Bun.sleep(1);

      // Then
      expect(status).toBe(HttpStatus.OK);
      expect(errors).toHaveBeenCalledTimes(1);
    });
  });
});
