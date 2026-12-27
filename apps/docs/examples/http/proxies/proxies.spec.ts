import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';
import type { BunAdapterOptions } from '@nestjs-bun/platform';

import { RunningApp } from '../../support/running-app.ts';
import { RunningExample } from '../../support/running-example.ts';
import { AppModule } from './app.module.ts';
import { ProxyExamples } from './options.ts';

const headers = {
  'X-Forwarded-For': '203.0.113.7',
  'X-Forwarded-Proto': 'https',
  'X-Forwarded-Host': 'api.example.com',
};

const askAdapter = async (
  adapter: BunAdapter,
  sent: Record<string, string> = headers,
): Promise<unknown> => {
  await using app = await RunningApp.start(
    await NestFactory.create(AppModule, adapter, { logger: false }),
  );

  return (await app.fetch('/whoami', { headers: sent })).json();
};

const ask = (options: BunAdapterOptions, sent = headers): Promise<unknown> =>
  askAdapter(new BunAdapter(options), sent);

const askSocket = async (trustProxy: boolean | string): Promise<unknown> => {
  const path = join(tmpdir(), `cats-${crypto.randomUUID()}.sock`);

  const app = await NestFactory.create(
    AppModule,
    new BunAdapter({ trustProxy }),
    {
      logger: false,
    },
  );

  await app.listen(path);

  try {
    return await (
      await fetch('http://localhost/whoami', { unix: path, headers })
    ).json();
  } finally {
    await app.close();
  }
};

describe('HTTP / Proxies', () => {
  it('ignores the headers by default', async () => {
    expect(await ask({})).toEqual({
      ip: '127.0.0.1',
      protocol: 'http',
      hostname: '127.0.0.1',
    });
  });

  it('reads them from a proxy that is trusted', async () => {
    expect(await ask({ trustProxy: 'loopback' })).toEqual({
      ip: '203.0.113.7',
      protocol: 'https',
      hostname: 'api.example.com',
    });
  });

  it('lets a client choose its address when everyone is trusted', async () => {
    const sent = { ...headers, 'X-Forwarded-For': '1.2.3.4, 203.0.113.7' };

    expect(await ask({ trustProxy: true }, sent)).toMatchObject({
      ip: '1.2.3.4',
    });
  });

  it('takes the last address that is not a trusted proxy', async () => {
    const sent = { ...headers, 'X-Forwarded-For': '1.2.3.4, 203.0.113.7' };

    expect(await ask({ trustProxy: 'loopback' }, sent)).toMatchObject({
      ip: '203.0.113.7',
    });
  });

  it('takes the address and the protocol from the first of two proxies', async () => {
    const trustProxy = ['loopback', '10.0.0.4'];
    const sent = {
      ...headers,
      'X-Forwarded-For': '1.2.3.4, 203.0.113.7, 10.0.0.4',
    };

    expect(await ask({ trustProxy }, sent)).toMatchObject({
      ip: '203.0.113.7',
      protocol: 'https',
    });
  });

  it('counts proxies with a function', async () => {
    const sent = { ...headers, 'X-Forwarded-For': '1.2.3.4, 203.0.113.7' };

    expect(await askAdapter(ProxyExamples.countProxies(), sent)).toMatchObject({
      ip: '203.0.113.7',
    });
  });

  it('shows a start that works', async () => {
    await using app = await RunningExample.start('http/proxies/main.ts');

    expect(await (await app.fetch('/whoami', { headers })).json()).toEqual({
      ip: '203.0.113.7',
      protocol: 'https',
      hostname: 'api.example.com',
    });
  });

  it('trusts the client of a Unix socket only with true', async () => {
    expect(await askSocket(true)).toMatchObject({
      ip: '203.0.113.7',
      protocol: 'https',
    });
    expect(await askSocket('loopback')).toEqual({
      protocol: 'http',
      hostname: 'localhost',
    });
  });

  it('trusts proxies in a private network, as containers have it', async () => {
    const trustProxy = ['loopback', 'uniquelocal'];
    const sent = {
      ...headers,
      'X-Forwarded-For': '1.2.3.4, 203.0.113.7, 172.18.0.2',
    };

    expect(await ask({ trustProxy }, sent)).toMatchObject({ ip: '203.0.113.7' });
    expect(await ask({ trustProxy: 'uniquelocal' })).toMatchObject({
      ip: '127.0.0.1',
    });
  });

  it('refuses a number', () => {
    expect(() => new BunAdapter({ trustProxy: Object(1).valueOf() })).toThrow(
      'trustProxy',
    );
  });
});
