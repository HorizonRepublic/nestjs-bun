import { Controller, Get, Module, Post } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '../src/index.ts';
import type { NestBunApplication } from '../src/index.ts';
import type { GatewayHandler } from '../src/internal.ts';
import { Loopback } from '../src/testing/loopback.ts';
import { TestCertificates } from '../src/testing/test-certificates.ts';

@Controller()
class PageController {
  @Get('*path')
  public read(): string {
    return 'a page';
  }

  @Post('*path')
  public write(): string {
    return 'a page';
  }
}

@Module({ controllers: [PageController] })
class PageModule {}

describe('Gateway handler on BunAdapter', () => {
  let app: NestBunApplication;
  let requests: unknown[];
  let timeouts: number[];
  let handler: GatewayHandler;

  const ask = async (path: string, init?: RequestInit): Promise<string> =>
    (await fetch(`${await app.getUrl()}${path}`, init)).text();

  beforeEach(async () => {
    requests = [];
    timeouts = [];

    handler = {
      websocket: {},
      owns: (): boolean => true,
      serves: (path, { headers }): boolean => path === '/chat' && !headers.has('x-page'),
      handle: async ({ url, query, ip }, webRequest, server): Promise<Response> => {
        jest.spyOn(server, 'timeout').mockImplementation((_request, seconds) => {
          timeouts.push(seconds);
        });

        requests.push({ url, query, ip, body: await webRequest.text() });

        if (query['fail'] !== undefined) throw new TypeError('on purpose');

        return new Response('a gateway', {
          headers: { 'content-length': query['large'] === undefined ? '9' : '9000000' },
        });
      },
    };

    app = await NestFactory.create<NestBunApplication>(
      PageModule,
      new BunAdapter({ idleTimeout: 7000 }),
      {
        logger: false,
      },
    );

    app.getHttpServer().handleGateways(handler);
    await app.listen(0, Loopback.host);
  });

  afterEach(async () => {
    await app.close();
  });

  it.each(['GET', 'POST'])('takes a %s it serves, with its body', async (method) => {
    // Given
    const body = method === 'POST' ? 'a message' : '';

    // When
    const answer = await ask('/chat?a=1', { method, ...(body === '' ? {} : { body }) });

    // Then
    expect(answer).toBe('a gateway');
    expect(requests).toEqual([{ url: '/chat?a=1', query: { a: '1' }, ip: Loopback.host, body }]);
  });

  it.each(['/chat', '/chat?fail=1'])('drops a client that is idle after %s', async (path) => {
    // When
    await ask(path);

    // Then
    expect(timeouts).toEqual([7]);
  });

  it('gives a client time for a large answer', async () => {
    // Given
    const leaving = new AbortController();

    // When
    await fetch(`${await app.getUrl()}/chat?large=1`, { signal: leaving.signal }).catch(() => null);
    leaving.abort();

    // Then
    expect(timeouts).toEqual([120]);
  });

  it.each([
    ['https', '/chat?large', true],
    ['https', '/chat', false],
    ['http', '/chat?large', false],
  ])('makes a closing server wait over %s after %s: %p', async (protocol, path, isWaiting) => {
    // Given
    const { ca, server } = await TestCertificates.create();

    const sut = await NestFactory.create<NestBunApplication>(PageModule, new BunAdapter(), {
      logger: false,
      ...(protocol === 'https' ? { httpsOptions: server } : {}),
    });

    const httpServer = sut.getHttpServer();
    const noteLargeAnswer = jest.spyOn(httpServer, 'noteLargeAnswer');

    httpServer.handleGateways(handler);
    await sut.listen(0, Loopback.host);

    // When
    await fetch(`${await sut.getUrl()}${path}`, { tls: { ca } }).catch(() => undefined);

    // Then
    expect(noteLargeAnswer).toHaveBeenCalledTimes(isWaiting ? 1 : 0);
    await sut.close();
  });

  it('answers 500 when it fails, but not why', async () => {
    // When
    const response = await fetch(`${await app.getUrl()}/chat?fail=1`);

    // Then
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('on purpose');
  });

  it.each<[string, string, Record<string, string>]>([
    ['another path', '/other', {}],
    ['a request it does not want', '/chat', { 'x-page': '1' }],
  ])('leaves %s to the routes', async (_name, path, headers) => {
    expect(await ask(path, { headers })).toBe('a page');
    expect(requests).toEqual([]);
  });
});
