import { mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';
import type { BunStaticAssetsOptions } from '@nestjs-bun/platform';

import { RunningApp } from '../../support/running-app.ts';
import { RunningExample } from '../../support/running-example.ts';
import { AppModule } from './app.module.ts';

const root = join(import.meta.dirname, 'public');
const page = await Bun.file(join(root, 'index.html')).text();

const start = async (
  options: BunStaticAssetsOptions,
  folder = root,
): Promise<RunningApp> => {
  const app = await NestFactory.create(AppModule, new BunAdapter(), {
    logger: false,
    abortOnError: false,
  });

  app.useStaticAssets(folder, options);

  return RunningApp.start(app);
};

describe('HTTP / Static files', () => {
  it('serves a folder below a prefix, next to the routes', async () => {
    await using app = await RunningExample.start('http/static-files/main.ts');

    const style = await app.fetch('/assets/cats.css');

    expect(style.headers.get('content-type')).toBe('text/css; charset=utf-8');
    expect(await style.text()).toContain('color');
    expect(await (await app.fetch('/assets/')).text()).toBe(page);
    expect((await app.fetch('/assets/.hidden')).status).toBe(404);
    expect((await app.fetch('/cats.css')).status).toBe(404);
    expect(await (await app.fetch('/api/cats')).json()).toEqual(['Tom', 'Mia']);

    expect(await (await app.fetch('/assets/dog.css')).json()).toEqual({
      message: 'Cannot GET /assets/dog.css',
      error: 'Not Found',
      statusCode: 404,
    });
  });

  it('serves a single file, and members only their folder', async () => {
    await using app = await RunningExample.start(
      'http/static-files/protected.ts',
      {
        MEMBER_TOKEN: 'some token',
      },
    );

    const ask = async (path: string, headers = {}): Promise<number> =>
      (await app.fetch(path, { headers })).status;

    const headers = { Authorization: 'Bearer some token' };

    expect(await ask('/favicon.ico')).toBe(200);
    expect(await ask('/members/plans.txt', headers)).toBe(200);
    expect(await ask('/members/plans.txt')).toBe(401);
    expect(await ask('/%6Dembers/plans.txt')).toBe(401);
    expect(await ask('/members%2Fplans.txt')).toBe(404);
    expect(await ask('/MEMBERS/plans.txt')).toBe(404);
  });

  it('follows the options', async () => {
    await using app = await start({
      prefix: '/assets',
      maxAge: '1y',
      immutable: true,
      extensions: ['html'],
      fallthrough: false,
      setHeaders: (response) => {
        response.set('X-Robots-Tag', 'none');
      },
    });

    const { headers } = await app.fetch('/assets/index');

    expect(headers.get('cache-control')).toBe(
      'public, max-age=31536000, immutable',
    );
    expect(headers.get('x-robots-tag')).toBe('none');
    expect((await app.fetch('/assets/cats.css', { method: 'POST' })).status).toBe(
      405,
    );

    expect(await (await app.fetch('/assets/dog.css')).json()).toEqual({
      statusCode: 404,
      message: 'Not Found',
    });
  });

  it('follows a link that leads out of the folder', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'docs-links-'));

    await symlink(
      join(import.meta.dirname, 'members', 'plans.txt'),
      join(folder, 'link.txt'),
    );

    await using app = await start({}, folder);

    expect((await app.fetch('/link.txt')).status).toBe(200);
    await rm(folder, { recursive: true });
  });

  it('starts without the folder, and refuses an option it does not know', async () => {
    await using app = await start({}, join(root, 'none'));

    expect((await app.fetch('/cats.css')).status).toBe(404);
    const misspelled = Object({ maxage: 1 });

    await expect(start(misspelled)).rejects.toThrow('"maxage"');
  });
});
