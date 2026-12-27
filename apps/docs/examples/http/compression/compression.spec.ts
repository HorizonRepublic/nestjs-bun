import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

import { RunningApp } from '../../support/running-app.ts';
import { RunningExample } from '../../support/running-example.ts';
import { AppModule as ModuleWithoutFiles } from './without-files.module.ts';

const gzip = { headers: { 'accept-encoding': 'gzip' } };
const plain = { headers: { 'accept-encoding': 'identity' } };
const start = { headers: { 'accept-encoding': 'gzip', range: 'bytes=0-11' } };

describe('HTTP / Compression', () => {
  it('compresses for a client that asks for it', async () => {
    await using app = await RunningExample.start('http/compression/main.ts');

    const compressed = await app.fetch('/cats', gzip);
    const whole = await app.fetch('/cats', plain);

    expect(compressed.headers.get('content-encoding')).toBe('gzip');
    expect(compressed.headers.get('vary')).toBe('Accept-Encoding');
    expect(whole.headers.get('content-encoding')).toBeNull();
    expect(await compressed.json()).toEqual(await whole.json());
  });

  it('sends a file whole when it is compressed', async () => {
    await using app = await RunningExample.start('http/compression/main.ts');

    const { status, headers } = await app.fetch('/files/cats.csv', start);

    expect(status).toBe(200);
    expect(headers.get('content-encoding')).toBe('gzip');
  });

  it('leaves files out', async () => {
    await using app = await RunningApp.start(
      await NestFactory.create(ModuleWithoutFiles, new BunAdapter(), {
        logger: false,
      }),
    );

    const part = await app.fetch('/files/cats.csv', start);

    expect((await app.fetch('/cats', gzip)).headers.get('content-encoding')).toBe(
      'gzip',
    );
    expect(part.status).toBe(206);
    expect(part.headers.get('content-encoding')).toBeNull();
    expect(await part.text()).toBe('id,name,bree');
  });
});
