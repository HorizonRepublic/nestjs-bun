import { connect } from 'node:net';

import { HttpStatus, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BunAdapter, ResponseAlreadySentError } from '../src/index.ts';
import type { BunHttpRequest, BunHttpResponse, NestBunApplication } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';
import { TestingRequest } from '../src/testing/testing-request.ts';

@Module({})
class EmptyModule {}

type Act = (request: BunHttpRequest, response: BunHttpResponse) => unknown;

describe('What code for Node reads from a request and a response', () => {
  let app: NestBunApplication;

  beforeEach(async () => {
    app = await NestFactory.create<NestBunApplication>(EmptyModule, new BunAdapter(), {
      logger: false,
    });
  });

  afterEach(async () => {
    await app.close();
  });

  const start = async (act: Act): Promise<string> => {
    app.use('/act', act);
    await app.listen(0, Loopback.host);

    return `${await app.getUrl()}/act`;
  };

  it('has the version and the headers in every form', () => {
    // When
    const sut = TestingRequest.create(undefined, { 'X-One': '1', accept: 'a/b' });

    // Then
    expect(sut.httpVersion).toBe('1.1');
    expect([sut.httpVersionMajor, sut.httpVersionMinor]).toEqual([1, 1]);
    expect(sut.rawHeaders.toSorted()).toEqual(['1', 'a/b', 'accept', 'x-one']);
    expect(sut.headersDistinct).toEqual({ accept: ['a/b'], 'x-one': ['1'] });
    expect(sut.trailers).toEqual({});
    expect(sut.trailersDistinct).toEqual({});
  });

  it.each([
    ['GET', 'Content-Length: 2\r\n\r\n{}'],
    ['HEAD', 'Content-Length: 2\r\n\r\n{}'],
    ['GET', 'Transfer-Encoding: chunked\r\n\r\n2\r\n{}\r\n0\r\n\r\n'],
  ])('announces no body of a %s, as there is none to read: %j', async (method, body) => {
    // Given
    const names = ['content-length', 'transfer-encoding'];
    const seen = Promise.withResolvers<unknown[]>();

    const url = await start((request, response) => {
      // Before and after the object of all headers is built
      const early = [request.is('json'), ...names.map((name) => request.readHeader(name))];
      const listed = names.map((name) => request.headers[name]);

      seen.resolve([...early, ...listed, request.is('json'), request.rawHeaders.length]);
      response.end();
    });

    // When
    const { port } = new URL(url);
    const client = connect(Number(port), Loopback.host);

    client.write(`${method} /act HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\n${body}`);

    // Then
    expect(await seen.promise).toEqual([null, ...Array(4).fill(undefined), null, 4]);
    client.destroy();
  });

  it.each(['GET', 'HEAD'])(
    'answers %s with the status of the head when a later one is none',
    async (method) => {
      // Given
      const url = await start((_request, response) => {
        response.writeHead(201, { 'x-a': '1' });
        response.statusCode = 700;
        response.write('x');
        response.end();
      });

      // When
      const sut = await fetch(url, { method });

      // Then
      expect([sut.status, sut.headers.get('x-a')]).toEqual([201, '1']);
    },
  );

  it('takes no second answer while a library still sends the first', async () => {
    // Given: compression writes the head within end(), and the body later
    let failure: unknown;

    const url = await start((_request, response) => {
      const end = response.end.bind(response);

      response.end = (body?: unknown): typeof response => {
        response.writeHead(response.statusCode);
        setTimeout(() => end(String(body)), 5);

        return response;
      };

      response.status(403).json({ a: 1 });
      response.statusCode = 200;

      try {
        response.json({ b: 1 });
      } catch (error) {
        failure = error;
      }
    });

    // When
    const sut = await fetch(url);

    // Then
    expect([sut.status, await sut.json()]).toEqual([403, { a: 1 }]);
    expect(failure).toBeInstanceOf(ResponseAlreadySentError);
  });

  it('has a signal that tells when the client has left', async () => {
    // Given
    const arrived = Promise.withResolvers<AbortSignal>();

    const url = await start(({ signal }) => {
      arrived.resolve(signal);
    });

    const leaving = new AbortController();
    const answer = fetch(url, { signal: leaving.signal }).catch(() => 'left');
    const signal = await arrived.promise;
    const wasAborted = signal.aborted;

    const hasLeft = new Promise((resolve) => {
      signal.addEventListener('abort', resolve);
    });

    // When
    leaving.abort();

    // Then
    expect(await answer).toBe('left');
    expect(await hasLeft).toBeInstanceOf(Event);
    expect(wasAborted).toBe(false);
  });

  it.each<[string, Act]>([
    ['response.destroy()', (_request, response): unknown => response.destroy()],
    ['request.destroy()', (request): unknown => request.destroy()],
    ['request.socket.destroy()', ({ socket }): unknown => socket.destroy()],
    ['a time limit', (_request, response): unknown => response.setTimeout(20)],
  ])('has a signal that tells of an answer cut by %s', async (_what, cut) => {
    // Given
    const cutOff = Promise.withResolvers<boolean>();

    const url = await start((request, response) => {
      const { signal } = request;

      signal.addEventListener('abort', () => {
        cutOff.resolve(signal.aborted);
      });

      cut(request, response);
    });

    // When
    await fetch(url).catch(() => undefined);

    // Then
    expect(await cutOff.promise).toBe(true);
  });

  it('has a signal that stays quiet once the answer is out', async () => {
    // Given
    const kept: AbortSignal[] = [];

    const url = await start((request, response) => {
      kept.push(request.signal);
      response.send('ok');
    });

    // When
    await (await fetch(url)).text();
    await new Promise(setImmediate);

    // Then
    expect(kept.map(({ aborted }) => aborted)).toEqual([false]);
  });

  it('takes the calls of long answers on the socket', async () => {
    // Given
    const url = await start(({ socket }, response) => {
      socket.setNoDelay(true).setKeepAlive(true).setTimeout(0);
      response.send('ok');
    });

    // When / Then
    expect(await (await fetch(url)).text()).toBe('ok');
  });

  it('calls back once the time of the socket is over', async () => {
    // Given
    const url = await start(({ socket }, response) => {
      socket.setTimeout(20, () => response.status(HttpStatus.GATEWAY_TIMEOUT).end());
    });

    // When / Then
    expect((await fetch(url)).status).toBe(HttpStatus.GATEWAY_TIMEOUT);
  });

  it('cuts an answer that the callback of the socket has not sent', async () => {
    // Given
    const onTimeout = jest.fn();
    const url = await start(({ socket }) => socket.setTimeout(20, onTimeout));

    // When
    const outcome = await fetch(url).catch(() => 'cut');

    // Then
    expect(outcome).toBe('cut');
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });

  it.each<[string, Act]>([
    ['its limit', ({ socket }): unknown => socket.setTimeout(10)],
    ['a limit of the request', (incoming): unknown => incoming.setTimeout(10, () => undefined)],
    ['the response', (_incoming, response): unknown => response.destroy()],
  ])('shows on the socket that %s has cut the answer', async (_name, cut) => {
    // Given
    const isClosed = Promise.withResolvers<boolean>();

    const url = await start((incoming, response) => {
      const { socket } = incoming;

      socket.on('close', () => {
        isClosed.resolve(socket.destroyed);
      });

      cut(incoming, response);
    });

    // When
    const outcome = await fetch(url).catch(() => 'cut');

    // Then
    expect(outcome).toBe('cut');
    expect(await isClosed.promise).toBe(true);
  });

  it('sends the whole answer that a callback gives in parts', async () => {
    // Given
    const url = await start(({ socket }, response) => {
      socket.setTimeout(10, () => {
        response.write('time');
        response.end('out');
      });
    });

    // When / Then
    expect(await (await fetch(url)).text()).toBe('timeout');
  });

  it('sends the last part before socket.destroy(), but not what waits for a slow client', async () => {
    // Given
    const finished: boolean[] = [];
    const isOver = Promise.withResolvers<void>();

    const url = await start(({ socket, url: path }, response) => {
      const isClosed = (): void => {
        finished.push(response.writableFinished);

        if (path === '/large') isOver.resolve();
      };

      response.on('close', isClosed).write('first ');
      response.end(path === '/large' ? Buffer.alloc(2 ** 26) : 'last');
      socket.destroy();
    });

    // When
    const small = await (await fetch(url)).text();
    const client = connect(Number(new URL(url).port), Loopback.host);

    client.write('GET /act/large HTTP/1.1\r\nHost: x\r\n\r\n');
    await isOver.promise;

    // Then
    expect(small).toBe('first last');
    expect(finished).toEqual([true, false]);
    client.destroy();
  });

  it('cuts an answer that has ended, but waits for a slow client', async () => {
    // Given
    const isOver = Promise.withResolvers<boolean>();

    const url = await start((_request, response) => {
      response.on('close', () => {
        isOver.resolve(response.writableFinished);
      });

      response.setTimeout(30).write('first');
      response.end(Buffer.alloc(2 ** 26));
    });

    const client = connect(Number(new URL(url).port), Loopback.host);

    // When
    client.write('GET /act HTTP/1.1\r\nHost: x\r\n\r\n');

    // Then
    expect(await isOver.promise).toBe(false);
    client.destroy();
  });

  it('takes a callback back with 0', async () => {
    // Given
    const onTimeout = jest.fn();

    const url = await start(({ socket }, response) => {
      socket.setTimeout(20, onTimeout).setTimeout(0, onTimeout);
      setTimeout(() => response.send('ok'), 50);
    });

    // When / Then
    expect(await (await fetch(url)).text()).toBe('ok');
    expect(onTimeout).not.toHaveBeenCalled();
  });

  it.each([2 ** 31, Infinity])('waits long for a limit of %d ms', async (limit) => {
    // Given
    const url = await start(({ socket }, response) => {
      socket.setTimeout(limit);
      setTimeout(() => response.send('ok'), 20);
    });

    // When / Then
    expect(await (await fetch(url)).text()).toBe('ok');
  });

  it('shows on the socket that it was destroyed', async () => {
    // Given
    const isClosed = Promise.withResolvers<boolean>();

    const url = await start(({ socket }) => {
      socket.destroy().on('close', () => {
        isClosed.resolve(socket.destroyed && !socket.writable);
      });
    });

    // When
    await fetch(url).catch(() => 'cut');

    // Then
    expect(await isClosed.promise).toBe(true);
  });

  it('lets middleware replace what it reads', () => {
    // Given
    const sut = TestingRequest.create();

    // When
    const { signal } = new AbortController();

    Object.assign(sut, { httpVersion: '2.0', rawHeaders: ['a', 'b'], trailers: { c: 'd' } });
    Object.assign(sut, { signal, trailersDistinct: { c: ['d'] } });

    // Then
    expect(sut.signal).toBe(signal);
    expect(sut.trailersDistinct).toEqual({ c: ['d'] });

    expect([sut.httpVersion, sut.rawHeaders, sut.trailers]).toEqual([
      '2.0',
      ['a', 'b'],
      { c: 'd' },
    ]);
  });

  it('writes a part of shared memory', async () => {
    // Given
    const url = await start((_request, response) => {
      response.write(new SharedArrayBuffer(3));
      response.end();
    });

    // When / Then
    expect((await (await fetch(url)).bytes()).length).toBe(3);
  });

  it('cuts the connection with socket.destroy()', async () => {
    // Given
    const url = await start(({ socket }) => socket.destroy());

    // When / Then
    expect(await fetch(url).catch(() => 'cut')).toBe('cut');
  });

  it('gives all headers of the answer, and takes several at once', () => {
    // Given
    const { res: sut } = TestingRequest.create();

    const cookies = new Headers([
      ['set-cookie', 'a=1'],
      ['set-cookie', 'b=2'],
    ]);

    // When
    sut.setHeaders(new Map([['X-One', '1']])).setHeaders(cookies);

    // Then
    expect(sut.getHeaders()).toEqual({ 'x-one': '1', 'set-cookie': ['a=1', 'b=2'] });
  });

  it.each<[string, Act]>([
    ['end() with an object', (_request, response): unknown => response.end(Object({ a: 1 }))],
    ['end() with a number', (_request, response): unknown => response.end(Object(5).valueOf())],
    [
      'a first write() of null',
      (_request, response): unknown => response.write(JSON.parse('null')),
    ],
  ])('leaves %s to the exception filters', async (_name, act) => {
    // Given
    const url = await start(act);

    // When / Then
    expect((await fetch(url)).status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
  });

  it('takes false for an empty end(), as Node does', async () => {
    // Given
    const url = await start((_request, response) => response.end(JSON.parse('false')));

    // When
    const sut = await fetch(url);

    // Then
    expect([sut.status, await sut.text()]).toEqual([HttpStatus.OK, '']);
  });

  it('tells the length of a redirect also behind middleware that replaced end()', async () => {
    // Given
    const url = await start((_request, response) => {
      const end = response.end.bind(response);

      response.end = (chunk: string): BunHttpResponse => end(chunk);
      response.redirect('/login');
    });

    // When
    const { headers } = await fetch(url, {
      method: 'HEAD',
      redirect: 'manual',
      headers: { accept: 'text/plain' },
    });

    // Then
    expect(headers.get('content-length')).toBe('28');
  });

  it('redirects past middleware that wraps what handlers send', async () => {
    // Given
    const url = await start((_request, response) => {
      const send = response.send.bind(response);

      response.send = (body): BunHttpResponse => send(`wrapped ${String(body)}`);
      response.redirect('/login');
    });

    // When
    const sut = await fetch(url, { redirect: 'manual', headers: { accept: 'text/plain' } });

    // Then
    expect(await sut.text()).toBe('Found. Redirecting to /login');
  });

  it.each<[string, Act]>([
    ['json()', (_request, response): unknown => response.json({ a: 1 })],
    ['send()', (_request, response): unknown => response.send('text')],
    ['bytes', (_request, response): unknown => response.send(Buffer.from('b'))],
    [
      'parts',
      (_request, response): unknown => {
        response.write('a');

        return response.end('b');
      },
    ],
  ])('still has the headers of %s once a slow answer has left', async (_name, act) => {
    // Given
    const seen = Promise.withResolvers<unknown[]>();

    const url = await start(async (request, response) => {
      response.on('finish', () => {
        setTimeout(() => {
          seen.resolve([
            response.getHeader('x-request-id'),
            response.getHeader('set-cookie'),
            response.getHeaderNames().includes('x-request-id'),
          ]);
        }, 5);
      });

      response.setHeader('x-request-id', 'r1').cookie('a', '1');
      await Bun.sleep(5);
      act(request, response);
    });

    // When
    await (await fetch(url)).text();

    // Then
    expect(await seen.promise).toEqual(['r1', ['a=1; Path=/'], true]);
  });

  it('has the type of an answer without headers of its own after it has left', async () => {
    // Given
    const seen = Promise.withResolvers<unknown>();

    const url = await start(async (_request, response) => {
      response.on('finish', () => {
        setTimeout(() => {
          seen.resolve(response.getHeader('content-type'));
        }, 5);
      });

      await Bun.sleep(5);
      response.json({ a: 1 });
    });

    // When
    await (await fetch(url)).text();

    // Then
    expect(await seen.promise).toBe('application/json; charset=utf-8');
  });

  it('keeps answering when code hangs data of its own on the request and the response', async () => {
    // Given
    const own = { a: 1 };
    const names = ['result', 'parts', 'timer', 'headers', 'common', 'finish', 'settings', 'server'];
    const mark = Object.fromEntries(names.map((name) => [name, own]));

    const url = await start((request, response) => {
      Object.assign(response, mark);
      Object.assign(request, { settings: own, server: own, parts: own, result: own });
      response.setHeader('x-ip', String(request.ip)).write(JSON.stringify(request.query));
      response.end();
    });

    // When
    const sut = await fetch(`${url}?a=1`);

    // Then
    expect([await sut.text(), sut.headers.get('x-ip')]).toEqual(['{"a":"1"}', '127.0.0.1']);
  });

  it('tells of the answer that was sent, not of a second one that was refused', async () => {
    // Given
    const { res: sut } = TestingRequest.create();

    sut.json({ a: 1 });

    // When / Then
    expect(() => sut.send('text')).toThrow('already sent');
    expect(sut.getHeader('content-type')).toBe('application/json; charset=utf-8');
  });

  it('redirects also when a wrapper passes on a second argument that is not set', async () => {
    // Given
    const url = await start((_request, response) =>
      Reflect.apply(response.redirect.bind(response), undefined, ['/login', undefined]),
    );

    // When
    const sut = await fetch(url, { redirect: 'manual' });

    // Then
    expect([sut.status, sut.headers.get('location')]).toEqual([HttpStatus.FOUND, '/login']);
  });

  it('tells of an error also when writeHead() came before it', async () => {
    // Given
    const url = await start((_request, response) => {
      response.writeHead(HttpStatus.OK);
      response.status(HttpStatus.INTERNAL_SERVER_ERROR).end('failed');
    });

    // When
    const sut = await fetch(url);

    // Then
    expect([sut.status, await sut.text()]).toEqual([HttpStatus.INTERNAL_SERVER_ERROR, 'failed']);
  });

  it('has the address of the server on the socket', async () => {
    // Given
    const url = await start(({ socket }, response) => response.json(socket.address()));

    // When
    const sut: unknown = await (await fetch(url)).json();

    // Then
    expect(sut).toMatchObject({ port: Number(new URL(url).port) });
    expect(TestingRequest.create().socket.address()).toEqual({});
  });

  it.each([false, true])(
    'leaves no header of a redirect without a status, wrapped: %p',
    (isWrapped) => {
      // Given
      const { res: sut } = TestingRequest.create();

      // As compression and sessions do
      if (isWrapped) sut.end = sut.end.bind(sut);

      // Then
      expect(() => {
        sut.redirect(Number.NaN, '/a');
      }).toThrow('NaN');

      expect(sut.hasHeader('location')).toBeFalse();
    },
  );

  it('lets who wraps the answer put the status of a redirect right', () => {
    // Given
    const { res: sut } = TestingRequest.create();
    const end = sut.end.bind(sut);

    sut.end = (): typeof sut => {
      sut.statusCode = 302;

      return end();
    };

    // When
    sut.redirect(999, '/a');

    // Then
    expect([sut.statusCode, sut.getHeader('location')]).toEqual([302, '/a']);
  });

  it('takes a URL for a redirect, and has the older name of the socket', () => {
    // Given
    const { res: sut } = TestingRequest.create();

    // Then
    expect(sut.connection).toBe(sut.socket);

    // When
    sut.redirect(Object(new URL('http://h.test/a b')));

    // Then
    expect(sut.getHeader('location')).toBe('http://h.test/a%20b');
  });

  it('has what every request of Node has, though Bun tells nothing of it', () => {
    // Given
    const { req: sut } = TestingRequest.create().res;

    // Then
    expect(sut.client).toBe(sut.socket);
    expect([sut.rawTrailers, sut.upgrade]).toEqual([[], false]);

    // When
    const changed = { rawTrailers: ['a', 'b'], upgrade: true, client: null };

    Object.assign(sut, changed);

    // Then
    expect<object>(sut).toMatchObject(changed);
  });

  it.each(['writeContinue', 'writeProcessing'] as const)(
    'calls back from %s(), which Bun sends by itself or not at all',
    async (name) => {
      // Given
      const url = await start((_request, response) => {
        response[name](() => response.send(name));
      });

      // When / Then
      expect(await (await fetch(url)).text()).toBe(name);
    },
  );

  it('leaves early hints out, and says that it has no trailers', async () => {
    // Given
    const { res: sut } = TestingRequest.create();

    // When
    await new Promise<void>((resolve) => {
      sut.writeEarlyHints({ link: '</a.css>; rel=preload' }, resolve);
    });

    // Then
    expect(() => sut.addTrailers({ 'x-sum': '1' })).toThrow('response.addTrailers()');
  });

  it.each([
    ['an Uint16Array', new Uint16Array([24_930, 25_444])],
    ['a DataView', new DataView(new TextEncoder().encode('badc').buffer)],
    ['an ArrayBuffer', new TextEncoder().encode('badc').buffer],
  ])('gives middleware that replaced end() the bytes of %s', async (_name, body) => {
    // Given
    const seen: unknown[] = [];

    const url = await start((_request, response) => {
      const end = response.end.bind(response);

      response.end = (chunk: Uint8Array): BunHttpResponse => {
        seen.push(Buffer.from(chunk).toString());

        return end(chunk);
      };

      response.send(body);
    });

    // When
    const text = await (await fetch(url)).text();

    // Then
    expect([text, seen]).toEqual(['badc', ['badc']]);
  });

  it('sends shared memory as bytes', async () => {
    // Given
    const shared = new SharedArrayBuffer(2);

    new Uint8Array(shared).set([111, 107]);

    const url = await start((_request, response) => response.send(shared));

    // When / Then
    expect(await (await fetch(url)).text()).toBe('ok');
  });

  it.each([
    ['entity.parse.failed', { 'content-type': 'application/json' }, '{'],
    ['entity.too.large', { 'content-type': 'application/json' }, `["${'x'.repeat(2e5)}"]`],
    ['encoding.unsupported', { 'content-type': 'application/json', 'content-encoding': 'x' }, '{}'],
    ['charset.unsupported', { 'content-type': 'application/json; charset=x' }, '{}'],
  ])('names a refused body "%s" to error middleware', async (type, headers, body) => {
    // Given
    app.useBodyParser('json');

    app.use(
      (error: { type?: string }, _request: unknown, response: BunHttpResponse, _next: unknown) =>
        response.status(HttpStatus.OK).send(error.type),
    );

    const url = await start(() => undefined);

    // When
    const sut = await fetch(url, { method: 'POST', headers, body });

    // Then
    expect(await sut.text()).toBe(type);
  });
});
