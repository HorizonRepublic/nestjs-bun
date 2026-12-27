import {
  Body,
  Controller,
  Get,
  Logger,
  Module,
  Param,
  Post,
  Res,
} from '@nestjs/common';
import { ExpressAdapter } from '@nestjs/platform-express';

import { BunAdapter } from '@nestjs-bun/platform';
import type { BunHttpResponse } from '@nestjs-bun/platform';

import type { RunningApp } from '../../support/running-app.ts';
import { serveOn } from '../support/serve-on.ts';
import { CatsController as OverlapController } from './overlap.controller.ts';
import { createApp } from './shadow.ts';

@Controller('cats')
class CatsController {
  @Get('text')
  public text(): string {
    return '<b>Tom</b>';
  }

  @Get('sent')
  public send(@Res() response: Pick<BunHttpResponse, 'send'>): void {
    response.send('<b>Tom</b>');
  }

  @Get('files/*path')
  public file(): string {
    return 'found';
  }

  @Get(':name')
  public findOne(@Param('name') name: string): object {
    return { name };
  }

  @Post()
  public create(@Body() cat: unknown): unknown {
    return cat;
  }
}

const onBoth = async (
  ask: (app: RunningApp) => Promise<unknown>,
): Promise<Record<'express' | 'bun', unknown>> => {
  await using express = await serveOn(new ExpressAdapter(), CatsController);
  await using bun = await serveOn(new BunAdapter(), CatsController);

  return { express: await ask(express), bun: await ask(bun) };
};

const readStatus = async (
  path: string,
): Promise<Record<'express' | 'bun', unknown>> =>
  onBoth(async (app) => (await app.fetch(path)).status);

const readHeader = async (
  path: string,
  name: string,
): Promise<Record<'express' | 'bun', unknown>> =>
  onBoth(async (app) => (await app.fetch(path)).headers.get(name));

describe('Coming to Bun / From Express: what changes without an error', () => {
  it.each(['/cats/text', '/cats/sent'])(
    'sends the text of %s as plain text',
    async (path) => {
      expect(await readHeader(path, 'content-type')).toEqual({
        express: 'text/html; charset=utf-8',
        bun: 'text/plain; charset=utf-8',
      });
    },
  );

  it('leaves the fields of a form flat', async () => {
    const body = new URLSearchParams({ 'owner[name]': 'Ann' });

    const cats = await onBoth(async (app) =>
      (await app.fetch('/cats', { method: 'POST', body })).json(),
    );

    expect(cats).toEqual({
      express: { owner: { name: 'Ann' } },
      bun: { 'owner[name]': 'Ann' },
    });
  });

  it('looks at the case of a path', async () => {
    expect(await readStatus('/CATS/Tom')).toEqual({ express: 200, bun: 404 });
  });

  it('sends no ETag', async () => {
    expect(await readHeader('/cats/Tom', 'etag')).toEqual({
      express: expect.stringContaining('W/'),
      bun: null,
    });
  });

  it('refuses long parameters and deep paths', async () => {
    expect(await readStatus(`/cats/${'a'.repeat(100)}`)).toEqual({
      express: 200,
      bun: 200,
    });
    expect(await readStatus(`/cats/${'a'.repeat(101)}`)).toEqual({
      express: 200,
      bun: 414,
    });
    expect(await readStatus(`/cats/files${'/a'.repeat(30)}`)).toEqual({
      express: 200,
      bun: 200,
    });
    expect(await readStatus(`/cats/files${'/a'.repeat(31)}`)).toEqual({
      express: 200,
      bun: 404,
    });
  });

  it('refuses a key that could change a prototype', async () => {
    const statuses = await onBoth(
      async (app) =>
        (
          await app.fetch('/cats', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{"__proto__":{"isAdmin":true}}',
          })
        ).status,
    );

    expect(statuses).toEqual({ express: 201, bun: 400 });
  });

  it('is told about routes that overlap while it still runs on Express', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);

    @Module({ controllers: [OverlapController] })
    class AppModule {}

    const app = await createApp(AppModule);

    await app.init();

    expect(warn.mock.calls.flat().join('\n')).toContain(
      'Route GET /cats/export (CatsController#exportAll) is shadowed by GET /cats/:name (CatsController#findOne).',
    );

    await app.close();
    warn.mockRestore();
  });
});
