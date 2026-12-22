import { Controller, Get, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '../src/index.ts';
import type { NestBunApplication, UpgradeHandler } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';

@Controller()
class PageController {
  @Get('*path')
  public read(): string {
    return 'a page';
  }
}

@Module({ controllers: [PageController] })
class PageModule {}

describe('Upgrades on BunAdapter', () => {
  let app: NestBunApplication;
  let requests: unknown[];

  const ask = async (path: string, headers: Record<string, string>): Promise<string> =>
    (await fetch(`${await app.getUrl()}${path}`, { headers })).text();

  beforeEach(async () => {
    requests = [];

    const handler: UpgradeHandler = {
      websocket: {},
      serves: (path) => path === '/ws',
      upgrade: ({ url, query, ip }) => {
        requests.push({ url, query, ip });

        return Promise.resolve(new Response('upgraded'));
      },
    };

    app = await NestFactory.create<NestBunApplication>(PageModule, new BunAdapter(), {
      logger: false,
    });

    app.getHttpServer().handleUpgrades(handler);
    await app.listen(0, Loopback.host);
  });

  afterEach(async () => {
    await app.close();
  });

  it.each(['websocket', 'WebSocket'])('go to their handler for "%s"', async (protocol) => {
    // When
    const answer = await ask('/ws?a=1', { upgrade: protocol, connection: 'upgrade' });

    // Then
    expect(answer).toBe('upgraded');
    expect(requests).toEqual([{ url: '/ws?a=1', query: { a: '1' }, ip: Loopback.host }]);
  });

  it.each<[string, string, Record<string, string>]>([
    ['another path', '/other', { upgrade: 'websocket' }],
    ['a plain request', '/ws', {}],
    ['another protocol', '/ws', { upgrade: 'h2c' }],
  ])('leave %s to the routes', async (_name, path, headers) => {
    expect(await ask(path, headers)).toBe('a page');
    expect(requests).toEqual([]);
  });
});
