// oxlint-disable-next-line no-restricted-imports -- the server of others that the adapter is mounted on
import { createServer } from 'node:http';
import { Readable } from 'node:stream';

import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Module,
  Post,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import type { BunHttpRequest, BunHttpResponse, NestBunApplication } from '../src/index.ts';
import { BunAdapter } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';
import { RawHttp } from '../src/testing/raw-http.ts';
import type { NodeListener } from '../src/types/node-listener.ts';

let left = Promise.withResolvers<void>();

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

  @Get('endless')
  public wait(@Res() response: BunHttpResponse): void {
    response.once('close', () => {
      left.resolve();
    });

    response.write('part');
  }

  @Get('internal')
  public hide(): string {
    return 'internal';
  }
}

@Module({ controllers: [ItemsController] })
class ItemsModule {}

const nameFilter = (name: string): ExceptionFilter => ({
  catch: (error: Error, host: ArgumentsHost): void => {
    const response: BunHttpResponse = host.switchToHttp().getResponse();

    response.status(HttpStatus.I_AM_A_TEAPOT).json({ name, message: error.message });
  },
});

describe('BunAdapter mounted on a server of node:http', () => {
  const apps: NestBunApplication[] = [];
  const servers: ReturnType<typeof createServer>[] = [];

  const createApp = async (adapter: BunAdapter, prefix?: string): Promise<NestBunApplication> => {
    const app = await NestFactory.create<NestBunApplication>(ItemsModule, adapter, {
      logger: false,
    });

    apps.push(app);
    if (prefix !== undefined) app.setGlobalPrefix(prefix);

    return app;
  };

  const serve = async (adapter: BunAdapter): Promise<number> => {
    const listener: NodeListener = adapter.getInstance();
    const server = createServer(listener);

    servers.push(server);

    await new Promise<void>((resolve) => {
      server.listen(0, Loopback.host, resolve);
    });

    const address = server.address();

    return typeof address === 'object' ? (address?.port ?? 0) : 0;
  };

  const start = async (): Promise<number> => {
    const adapter = new BunAdapter();

    await (await createApp(adapter)).init();

    return serve(adapter);
  };

  afterEach(async () => {
    left = Promise.withResolvers<void>();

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

  it.each([
    ['/internal', HttpStatus.OK],
    ['http://shop.example/internal', HttpStatus.OK],
    ['/public/../internal', HttpStatus.NOT_FOUND],
    ['/public/%2e%2e/internal', HttpStatus.NOT_FOUND],
    ['/./internal', HttpStatus.NOT_FOUND],
    ['/public\\..\\internal', HttpStatus.NOT_FOUND],
    ['//internal', HttpStatus.NOT_FOUND],
    ['/%zz', HttpStatus.BAD_REQUEST],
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

  it.each(['a b', 'x/internal?', 'x/internal#', 'user@x', '[::1', ''])(
    'reads the path from the target, whatever the Host %p is',
    async (host) => {
      // Given
      const port = await start();

      // When
      const answer = await RawHttp.send(port, `GET /missing HTTP/1.1\r\nHost: ${host}`);

      // Then
      expect(RawHttp.readStatus(answer)).toBeWithin(HttpStatus.BAD_REQUEST, 405);
    },
  );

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
});
