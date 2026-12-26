import { AsyncLocalStorage } from 'node:async_hooks';
import { once } from 'node:events';
import { unlink } from 'node:fs/promises';
// oxlint-disable-next-line no-restricted-imports -- the server of others that the adapter is mounted on
import { createServer, ServerResponse as HttpResponse } from 'node:http';
// oxlint-disable-next-line no-restricted-imports -- see above
import type { IncomingMessage, ServerResponse } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';

import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Module,
  Param,
  Post,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NodeAdapter } from '@nestjs/platform-node';

import type { BunHttpRequest, BunHttpResponse, NestBunApplication } from '../src/index.ts';
import { BunAdapter } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';
import { RawHttp } from '../src/testing/raw-http.ts';
import type { NodeListener } from '../src/types/node-listener.ts';

let left = Promise.withResolvers<void>();

// The client has the head of /quiet
let headSeen = Promise.withResolvers<void>();

const largeSize = 2 ** 25;
let fileSent = Promise.withResolvers<unknown>();

@Controller()
class ItemsController {
  @Get('seen')
  public show(@Req() { url, ip, protocol, headers, hostname }: BunHttpRequest): object {
    return { url, ip, protocol, hostname, cookie: headers['cookie'] };
  }

  @Post('items')
  public add(@Body() body: unknown): unknown {
    return body;
  }

  @Post('given')
  public tell(@Req() request: BunHttpRequest): object {
    const { rawBody, originalUrl, url, method, query, ip } = request;
    const body = Reflect.get(request, 'body');
    const user = Reflect.get(request, 'user');
    const isKept = request.body === body;

    request.body = { changed: body };
    if (user !== undefined) Reflect.set(request, 'user', 'replaced');

    return {
      body: request.body,
      isKept,
      raw: rawBody?.toString(),
      complete: request.complete,
      originalUrl,
      url,
      method,
      query,
      ip,
      user,
    };
  }

  @Get('cookies')
  public bake(@Res({ passthrough: true }) response: BunHttpResponse): string {
    response.cookie('a', '1').cookie('b', '2');

    return 'ok';
  }

  @Delete('items')
  @HttpCode(HttpStatus.NO_CONTENT)
  public drop(): void {
    // Nothing to tell
  }

  @Get('file')
  public read(): StreamableFile {
    return new StreamableFile(Readable.from([Buffer.from('part one, '), Buffer.from('part two')]));
  }

  @Get('broken')
  public fail(@Res() response: BunHttpResponse): void {
    response.write('part');
    setTimeout(() => response.destroy(), 5);
  }

  @Get('large')
  public async sendLarge(@Res() response: BunHttpResponse): Promise<void> {
    const path = join(tmpdir(), `node-listener-${process.pid}`);

    await Bun.write(path, new Uint8Array(largeSize));

    response
      .setTimeout(20, () => response.status(HttpStatus.SERVICE_UNAVAILABLE).send('late'))
      .sendFile(path, async (error?: NodeJS.ErrnoException) => {
        fileSent.resolve(error?.code);
        await unlink(path);
      });
  }

  @Get('endless')
  public wait(@Res() response: BunHttpResponse): void {
    response.once('close', () => {
      left.resolve();
    });

    response.write('part');
  }

  @Get('quiet')
  public stayQuiet(@Res() response: BunHttpResponse): void {
    response.type('text/event-stream').flushHeaders();
    void headSeen.promise.then(() => response.end('at last'));
  }

  @Get('mismeasured')
  public copy(@Res({ passthrough: true }) response: BunHttpResponse): string {
    // As after unpacking what another server sent
    response.setHeader('content-length', '3');

    return 'longer than that';
  }

  @Post('unread')
  public skip(): string {
    return 'answered';
  }

  @Get('named/:name')
  public name(@Param('name') name: string): string {
    return name;
  }

  @Get('internal')
  public hide(): string {
    return 'internal';
  }
}

@Module({ controllers: [ItemsController] })
class ItemsModule {}

const readBytes = async (request: IncomingMessage): Promise<Buffer> => {
  const parts: Uint8Array[] = [];

  for await (const part of request) parts.push(part);

  return Buffer.concat(parts);
};

const prepareAll = async (request: IncomingMessage): Promise<void> => {
  Object.assign(request, {
    rawBody: await readBytes(request),
    body: { parsed: true },
    originalUrl: '/front/given',
    query: { from: 'front' },
    ip: '10.0.0.9',
    user: { id: 7 },
  });
};

const keepBytes = async (request: IncomingMessage): Promise<void> => {
  Object.assign(request, { rawBody: await readBytes(request) });
};

// As platforms do that parse a body only for those who ask
const parseLater = (request: IncomingMessage): void => {
  const settle = (value: unknown): void => {
    Object.defineProperty(request, 'body', {
      configurable: true,
      enumerable: true,
      writable: true,
      value,
    });
  };

  Object.defineProperty(request, 'body', {
    configurable: true,
    enumerable: true,
    get: () => {
      const body = { parsed: 'when asked for' };

      settle(body);

      return body;
    },
    set: settle,
  });
};

const setBytes = (request: IncomingMessage): void => {
  Object.assign(request, { body: Buffer.from('{"name":"Tom"}') });
};

// A body that cannot be parsed matters only to those who ask for it
const failLater = async (request: IncomingMessage): Promise<void> => {
  await readBytes(request);

  Object.defineProperty(request, 'body', {
    configurable: true,
    enumerable: true,
    get: () => {
      throw new SyntaxError('no JSON');
    },
  });
};

const nameFilter = (name: string): ExceptionFilter => ({
  catch: (error: Error, host: ArgumentsHost): void => {
    const response: BunHttpResponse = host.switchToHttp().getResponse();

    response.status(HttpStatus.I_AM_A_TEAPOT).json({ name, message: error.message });
  },
});

describe('BunAdapter mounted on a server of node:http', () => {
  const apps: NestBunApplication[] = [];
  const servers: ReturnType<typeof createServer>[] = [];

  const createApp = async (
    adapter: BunAdapter | NodeAdapter,
    prefix?: string,
  ): Promise<NestBunApplication> => {
    const app = await NestFactory.create<NestBunApplication>(ItemsModule, adapter, {
      logger: false,
    });

    apps.push(app);
    if (prefix !== undefined) app.setGlobalPrefix(prefix);

    return app;
  };

  const serve = async (
    adapter: BunAdapter | NodeAdapter,
    prepare?: (request: IncomingMessage) => void | Promise<void>,
  ): Promise<number> => {
    const answer: NodeListener = adapter.getInstance();

    const listener = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
      await prepare?.(request);
      answer(request, response);
    };

    const server = createServer((request, response) => void listener(request, response));

    servers.push(server);

    await new Promise<void>((resolve) => {
      server.listen(0, Loopback.host, resolve);
    });

    const address = server.address();

    return typeof address === 'object' ? (address?.port ?? 0) : 0;
  };

  const start = async (prefix?: string): Promise<number> => {
    const adapter = new BunAdapter();

    await (await createApp(adapter, prefix)).init();

    return serve(adapter);
  };

  afterEach(async () => {
    left = Promise.withResolvers<void>();
    headSeen = Promise.withResolvers<void>();
    fileSent = Promise.withResolvers();

    for (const server of servers.splice(0)) {
      server.closeAllConnections();
      server.close();
    }

    await Promise.all(apps.splice(0).map((app) => app.close()));
  });

  it('gives a handler the request as it came', async () => {
    // Given
    const port = await start();

    // When
    const response = await fetch(`http://${Loopback.host}:${port}/seen?a=1&b=%20`, {
      headers: { cookie: 'x=1; y=2', host: 'shop.example' },
    });

    // Then
    expect(await response.json()).toEqual({
      url: '/seen?a=1&b=%20',
      ip: Loopback.host,
      protocol: 'http',
      hostname: 'shop.example',
      cookie: 'x=1; y=2',
    });
  });

  it('sends the head of an answer whose first part is still to come', async () => {
    // Given
    const port = await start();

    // When
    const response = await fetch(`http://${Loopback.host}:${port}/quiet`);

    headSeen.resolve();

    // Then
    expect(await response.text()).toBe('at last');
  });

  it.each([
    ['ERR_HTTP_TRAILER_INVALID', 'at last'],
    ['ERR_INVALID_CHAR', 'cut'],
    [undefined, 'cut'],
  ])('survives a head that a library in front fails with %p', async (code, expected) => {
    // Given
    const adapter = new BunAdapter();
    const tried = Promise.withResolvers<void>();

    await (await createApp(adapter)).init();

    const answer: NodeListener = adapter.getInstance();

    const server = createServer((request, response) => {
      response.flushHeaders = (): never => {
        tried.resolve();

        throw Object.assign(new TypeError('no head'), { code });
      };

      answer(request, response);
    });

    servers.push(server);
    server.listen(0, Loopback.host);
    await once(server, 'listening');

    // When
    const { port } = Object(server.address());
    const response = fetch(`http://${Loopback.host}:${port}/quiet`).then((sut) => sut.text());

    await tried.promise;
    headSeen.resolve();

    // Then
    expect(await response.catch(() => 'cut')).toBe(expected);
  });

  it.each([
    ['a body of known length', JSON.stringify({ name: 'Tom' })],
    [
      'a body in chunks',
      Readable.toWeb(Readable.from([Buffer.from('{"name":'), Buffer.from('"Tom"}')])),
    ],
  ])('reads %s', async (_case, body) => {
    // Given
    const port = await start();

    // When
    const response = await fetch(`http://${Loopback.host}:${port}/items`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    });

    // Then
    expect([response.status, await response.json()]).toEqual([HttpStatus.CREATED, { name: 'Tom' }]);
  });

  it('answers a wrapper for serverless platforms, whose request is no stream', async () => {
    // Given
    const adapter = new BunAdapter();

    await (await createApp(adapter)).init();

    const answer: NodeListener = adapter.getInstance();

    const incoming = Object.assign(Readable.from([]), {
      method: 'GET',
      url: '/quiet',
      headers: {},
      socket: {},
    });

    // As "serverless-http" and "@codegenie/serverless-express" make it
    const outgoing = new HttpResponse(Object({ method: 'GET' }));
    const sent = new PassThrough();
    let text = '';

    sent.setEncoding('utf8').on('data', (part: string) => {
      text += part;
    });

    outgoing.assignSocket(Object(sent));
    headSeen.resolve();

    // When
    answer(Object(incoming), outgoing);
    await once(outgoing, 'finish');

    // Then: the pipeline cleans up as "finish" comes, where an error would end the process
    await new Promise((resolve) => {
      setImmediate(resolve);
    });

    expect(outgoing.statusCode).toBe(200);
    expect(text).toContain('at last');
  });

  describe('with a request the server in front has prepared', () => {
    const text = '{"name":"Tom"}';

    it.each([
      ['all that it has set', prepareAll],
      ['only the bytes of a body that it has read', keepBytes],
      ['a body that is parsed when somebody asks', parseLater],
      ['nothing', undefined],
    ])('gives the handler %s, as NodeAdapter does', async (_case, prepare) => {
      // Given
      const ask = async (adapter: BunAdapter | NodeAdapter): Promise<unknown> => {
        await (await createApp(adapter)).init();

        const response = await fetch(
          `http://${Loopback.host}:${await serve(adapter, prepare)}/given`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: text,
          },
        );

        return response.json();
      };

      // When
      const actual = await ask(new BunAdapter());

      // Then
      expect(actual).toEqual(await ask(new NodeAdapter()));
      expect(actual).toHaveProperty('isKept', true);
    });

    it('knows the URL as the server in front got it, as NodeAdapter does', async () => {
      // Given
      const seen: unknown[] = [];

      const ask = async (adapter: BunAdapter | NodeAdapter): Promise<void> => {
        const app = await createApp(adapter);

        app.use((request: BunHttpRequest, _response: unknown, next: () => void) => {
          seen.push(Reflect.apply(adapter.getRequestUrl.bind(adapter), undefined, [request]));
          seen.push(request.baseUrl);
          next();
        });

        app.use('/given', (request: BunHttpRequest, _response: unknown, next: () => void) => {
          seen.push(request.baseUrl);
          next();
        });

        await app.init();

        const port = await serve(adapter, (request) => {
          Object.assign(request, { originalUrl: '/front/given', baseUrl: '/front', url: '/given' });
        });

        await fetch(`http://${Loopback.host}:${port}/front/given`, { method: 'POST' });
      };

      // When
      await ask(new BunAdapter());
      await ask(new NodeAdapter());

      // Then
      const expected = ['/front/given', '/front', '/front/given'];

      expect(seen).toEqual([...expected, ...expected]);
    });

    it('shares what it has set, whoever replaces it', async () => {
      // Given
      const adapter = new BunAdapter();
      const fronts: IncomingMessage[] = [];

      await (await createApp(adapter)).init();

      const port = await serve(adapter, (request) => {
        fronts.push(Object.assign(request, { user: { id: 7 } }));
      });

      // When
      const response = await fetch(`http://${Loopback.host}:${port}/given`, { method: 'POST' });

      // Then
      expect(await response.json()).toHaveProperty('user', { id: 7 });
      expect(fronts.map((request) => Reflect.get(request, 'user'))).toEqual(['replaced']);
    });

    it.each<[string, (request: IncomingMessage) => void | Promise<void>, string, string, string]>([
      [
        'parses bytes of JSON that nobody has read',
        setBytes,
        'application/json',
        '{"name":"Tom"}',
        '/items',
      ],
      ['gives bytes that no parser takes', setBytes, 'text/plain', '"type":"Buffer"', '/given'],
      ['needs no body that nobody asks for', failLater, 'application/json', 'answered', '/unread'],
    ])('%s', async (_what, prepare, type, expected, path) => {
      // Given
      const adapter = new BunAdapter();

      await (await createApp(adapter)).init();

      const port = await serve(adapter, prepare);

      // When
      const response = await fetch(`http://${Loopback.host}:${port}${path}`, {
        method: 'POST',
        headers: { 'content-type': type },
        body: text,
      });

      // Then
      expect(await response.text()).toMatch(expected);
    });
  });

  it('refuses a body past the limit', async () => {
    // Given
    const port = await start();

    // When
    const response = await fetch(`http://${Loopback.host}:${port}/items`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify('a'.repeat(200_000)),
    });

    // Then
    expect(response.status).toBe(HttpStatus.PAYLOAD_TOO_LARGE);
  });

  it('sends each cookie on its own, a stream, and an answer without a body', async () => {
    // Given
    const origin = `http://${Loopback.host}:${await start()}`;

    // When
    const cookies = await fetch(`${origin}/cookies`);
    const file = await fetch(`${origin}/file`);
    const head = await fetch(`${origin}/file`, { method: 'HEAD' });
    const empty = await fetch(`${origin}/items`, { method: 'DELETE' });

    // Then
    expect(cookies.headers.getSetCookie()).toEqual(['a=1; Path=/', 'b=2; Path=/']);
    expect(await file.text()).toBe('part one, part two');
    expect([head.status, await head.text()]).toEqual([HttpStatus.OK, '']);
    expect([empty.status, await empty.text()]).toEqual([HttpStatus.NO_CONTENT, '']);
  });

  it('cuts the connection of an answer that broke off', async () => {
    // Given
    const port = await start();

    // When
    const answer = await RawHttp.send(port, 'GET /broken HTTP/1.1\r\nHost: x');

    // Then
    expect(answer).toContain('part');
    expect(answer).not.toContain('0\r\n\r\n');
  });

  it('tells the response when the client leaves', async () => {
    // Given
    const port = await start();
    const client = new AbortController();

    const response = await fetch(`http://${Loopback.host}:${port}/endless`, {
      signal: client.signal,
    });

    // When
    client.abort();

    // Then
    expect(response.status).toBe(HttpStatus.OK);
    await expect(left.promise).resolves.toBeUndefined();
  });

  it('tells the callback of sendFile() that the client has left', async () => {
    // Given
    const port = await start();
    const client = connect(port, Loopback.host);

    client.write('GET /large HTTP/1.1\r\nHost: x\r\n\r\n');
    await once(client, 'readable');

    // When
    client.destroy();

    // Then
    expect(await fileSent.promise).toBe('ECONNABORTED');
  });

  it('gives a file more time than setTimeout() gives an answer', async () => {
    // Given: read more slowly than the limit
    const port = await start();
    const response = await fetch(`http://${Loopback.host}:${port}/large`);

    await Bun.sleep(60);

    // When
    const { length } = await response.bytes();

    // Then
    expect(length).toBe(largeSize);
    expect(await fileSent.promise).toBeUndefined();
  });

  it.each([
    ['/internal', HttpStatus.OK],
    ['/named/a%20b{c}', HttpStatus.OK],
    ['/named/a%2Fb^', HttpStatus.OK],
    ['http://shop.example/internal', HttpStatus.OK],
    ['/public/../internal', HttpStatus.NOT_FOUND],
    ['/public/%2e%2e/internal', HttpStatus.NOT_FOUND],
    ['/./internal', HttpStatus.NOT_FOUND],
    ['/public\\..\\internal', HttpStatus.NOT_FOUND],
    ['//internal', HttpStatus.NOT_FOUND],
    ['/%zz', HttpStatus.BAD_REQUEST],
    ['http://shop.example', HttpStatus.NOT_FOUND],
    ['http://shop.example?/internal', HttpStatus.NOT_FOUND],
    ['http:///x/internal', HttpStatus.BAD_REQUEST],
    ['ftp://shop.example/internal', HttpStatus.BAD_REQUEST],
    ['/internal#/public', HttpStatus.BAD_REQUEST],
    ['/internal?a=1#/public', HttpStatus.BAD_REQUEST],
    ['*', HttpStatus.BAD_REQUEST],
    ['internal', HttpStatus.BAD_REQUEST],
  ])('answers the target %s with %i, as on its own server', async (target, status) => {
    // Given
    const port = await start();

    // When
    const answer = await RawHttp.send(port, `GET ${target} HTTP/1.1\r\nHost: x`);

    // Then
    expect(RawHttp.readStatus(answer)).toBe(status);
  });

  it.each([
    ['', HttpStatus.OK],
    ['shop.example:8080', HttpStatus.OK],
    ['[::1]:80', HttpStatus.OK],
    ['a b', HttpStatus.BAD_REQUEST],
    ['x/internal?', HttpStatus.BAD_REQUEST],
    ['x?a=', HttpStatus.BAD_REQUEST],
    ['user@x', HttpStatus.BAD_REQUEST],
  ])('reads the URL of a request with the Host %p with %i', async (host, status) => {
    // Given
    const port = await start();

    // When
    const answer = await RawHttp.send(port, `GET /internal HTTP/1.1\r\nHost: ${host}`);

    // Then
    expect(RawHttp.readStatus(answer)).toBe(status);
  });

  it('answers a path that cannot be decoded below any prefix, and goes on', async () => {
    // Given
    const port = await start('api');

    // When
    const answers = [
      await RawHttp.send(port, 'GET /%zz HTTP/1.1\r\nHost: x'),
      await RawHttp.send(port, 'GET /api/%zz HTTP/1.1\r\nHost: x'),
      await RawHttp.send(port, 'GET /api/internal HTTP/1.1\r\nHost: x'),
    ];

    // Then
    expect(answers.map((answer) => RawHttp.readStatus(answer))).toEqual([
      HttpStatus.BAD_REQUEST,
      HttpStatus.BAD_REQUEST,
      HttpStatus.OK,
    ]);
  });

  it('lets no wrong length of a handler run into the next answer', async () => {
    // Given
    const origin = `http://${Loopback.host}:${await start()}`;

    // When
    const first = await fetch(`${origin}/mismeasured`);
    const text = await first.text();
    const next = await fetch(`${origin}/internal`);

    // Then
    expect([text, await next.text()]).toEqual(['longer than that', 'internal']);
  });

  it('serves the next request of a connection after a body nobody read', async () => {
    // Given
    const port = await start();
    const body = 'x'.repeat(2 ** 20);
    const client = connect(port, Loopback.host);
    const isDone = Promise.withResolvers<void>();
    let text = '';

    client.setEncoding('utf8').on('data', (part: string) => {
      text += part;
      if (text.includes('internal')) isDone.resolve();
    });

    // When
    client.write(
      `POST /unread HTTP/1.1\r\nHost: x\r\nContent-Type: a/b\r\nContent-Length: ${body.length}\r\n\r\n${body}`,
    );

    client.write('GET /internal HTTP/1.1\r\nHost: x\r\n\r\n');
    await isDone.promise;
    client.destroy();

    // Then
    expect(text.match(/HTTP\/1.1 \d+/g)).toEqual(['HTTP/1.1 201', 'HTTP/1.1 200']);
  });

  it('serves the next request of a connection after a body that broke the limit half-way', async () => {
    // Given
    const port = await start();
    const chunk = `10000\r\n${'x'.repeat(2 ** 16)}\r\n`;
    const client = connect(port, Loopback.host);
    const isDone = Promise.withResolvers<void>();
    let text = '';

    client.setEncoding('utf8').on('data', (part: string) => {
      text += part;
      if (text.endsWith('internal\r\n0\r\n\r\n')) isDone.resolve();
    });

    // When
    client.write(
      `POST /items HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n${chunk.repeat(16)}0\r\n\r\n`,
    );

    client.write('GET /internal HTTP/1.1\r\nHost: x\r\n\r\n');
    await isDone.promise;
    client.destroy();

    // Then
    expect(text.match(/HTTP\/1.1 \d+/g)).toEqual(['HTTP/1.1 413', 'HTTP/1.1 200']);
  });

  it('answers 503 once the application closes, if it is told to', async () => {
    // Given
    const adapter = new BunAdapter();

    const app = await NestFactory.create<NestBunApplication>(ItemsModule, adapter, {
      logger: false,
      return503OnClosing: true,
    });

    await app.init();

    const port = await serve(adapter);

    // When
    await app.close();

    const answer = await RawHttp.send(port, 'GET /internal HTTP/1.1\r\nHost: x');

    // Then
    expect(RawHttp.readStatus(answer)).toBe(HttpStatus.SERVICE_UNAVAILABLE);
  });

  it('gives integrations methods that are those of the adapter', async () => {
    // Given
    const adapter = new BunAdapter();
    const app = await createApp(adapter);
    const instance: BunAdapter = adapter.getInstance();

    // When
    instance.use('/direct', (_request: BunHttpRequest, response: BunHttpResponse) => {
      response.send('direct');
    });

    await app.init();

    // Then
    expect((await app.inject('/direct')).body).toBe('direct');
    expect(instance.getType()).toBe(adapter.getType());
  });

  it('gives an error outside the prefix of the only application to its filters', async () => {
    // Given
    const app = await createApp(new BunAdapter(), 'shop');

    app.useGlobalFilters(nameFilter('shop'));

    app.use('/refused', () => {
      throw new TypeError('refused');
    });

    await app.init();

    // When
    const answer = await app.inject('/refused');

    // Then
    expect(answer.json()).toEqual({ name: 'shop', message: 'refused' });
  });

  it('gives errors and unknown paths to the filters of the application they belong to', async () => {
    // Given
    const adapter = new BunAdapter();
    const root = await createApp(adapter);
    const shop = await createApp(adapter, 'shop');

    root.useGlobalFilters(nameFilter('root'));
    shop.useGlobalFilters(nameFilter('shop'));

    adapter.use('/shop/refused', () => {
      throw new TypeError('refused');
    });

    adapter.use('/refused', () => {
      throw new TypeError('refused');
    });

    await root.init();
    await shop.init();

    // When
    const bodies = await Promise.all(
      ['/missing', '/shop/missing', '/shopping', '/refused', '/shop/refused'].map(
        async (path) => (await root.inject(path)).json<{ name: string }>().name,
      ),
    );

    // Then
    expect(bodies).toEqual(['root', 'shop', 'root', 'root', 'shop']);
  });

  it.each([
    ['the outer one first', ['shop', 'shop/admin']],
    ['the inner one first', ['shop/admin', 'shop']],
  ])('tells a prefix inside another apart, with %s', async (_case, prefixes) => {
    // Given
    const adapter = new BunAdapter();

    for (const prefix of prefixes) {
      // oxlint-disable-next-line no-await-in-loop -- the order is what is tested
      const app = await createApp(adapter, prefix);

      app.useGlobalFilters(nameFilter(prefix));
      // oxlint-disable-next-line no-await-in-loop -- as above
      await app.init();
    }

    // When
    const bodies = await Promise.all(
      ['/shop/missing', '/shop/admin/missing'].map(
        async (path) => (await adapter.inject(path)).json<{ name: string }>().name,
      ),
    );

    // Then
    expect(bodies).toEqual(['shop', 'shop/admin']);
  });

  it('tells of the end of an answer outside of the context of another request that destroys it', async () => {
    // Given
    const context = new AsyncLocalStorage<string>();
    const arrival = Promise.withResolvers<BunHttpResponse>();
    const isClosed = Promise.withResolvers<void>();
    const stores: unknown[] = [];
    const adapter = new BunAdapter();
    const app = await createApp(adapter);

    app.use('/hangs', (request: BunHttpRequest, response: BunHttpResponse) => {
      request.socket.on('close', () => {
        stores.push(context.getStore());
        isClosed.resolve();
      });

      response.on('close', () => stores.push(context.getStore()));
      response.write('part');
      arrival.resolve(response);
    });

    app.use('/cuts', async (_request: BunHttpRequest, response: BunHttpResponse) => {
      const other = await arrival.promise;

      context.run('another', () => other.destroy());
      response.end('done');
    });

    await app.init();

    const origin = `http://${Loopback.host}:${await serve(adapter)}`;

    const cut = fetch(`${origin}/hangs`)
      .then((answer) => answer.text())
      .catch(() => 'cut');

    await arrival.promise;

    // When
    await fetch(`${origin}/cuts`);

    // Then
    expect(await cut).toBe('cut');
    await isClosed.promise;
    expect(stores).toEqual([undefined, undefined]);
  });
});
