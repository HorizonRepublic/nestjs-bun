import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

import { RunningExample } from '../support/running-example.ts';
import { AppModule } from './app.module.ts';

describe('HTTP adapter', () => {
  it('starts as on the page', async () => {
    await using app = await RunningExample.start('http-adapter/main.ts');

    expect(await (await app.fetch('/cats')).json()).toEqual(['Tom', 'Mia']);
  });

  it('takes options of the adapter and of Nest', async () => {
    await using app = await RunningExample.start('http-adapter/options.ts');

    expect((await app.fetch('/cats')).status).toBe(200);
  });

  it('refuses an option it does not know', () => {
    const mistyped: object = { trustproxy: true };
    const inSeconds = { idleTimeout: 75 };

    expect(() => new BunAdapter(mistyped)).toThrow(
      'BunAdapter has no option "trustproxy"',
    );
    expect(() => new BunAdapter(inSeconds)).toThrow(
      'use milliseconds, not the seconds of Bun.serve',
    );
  });

  it('listens on a Unix socket', async () => {
    const app = await NestFactory.create(AppModule, new BunAdapter(), {
      logger: false,
    });
    const unix = join(tmpdir(), `cats-${process.pid}.sock`);

    await app.listen(unix);

    expect((await fetch('http://localhost/cats', { unix })).status).toBe(200);
    await app.close();
  });
});
