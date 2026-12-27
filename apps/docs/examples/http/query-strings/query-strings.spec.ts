import { NestFactory } from '@nestjs/core';

import * as qs from 'qs';

import { BunAdapter } from '@nestjs-bun/platform';
import type { BunAdapterOptions } from '@nestjs-bun/platform';

import { RunningApp } from '../../support/running-app.ts';
import { RunningExample } from '../../support/running-example.ts';
import { AppModule } from './app.module.ts';

const repeat = (count: number): string => `?${'toy=ball&'.repeat(count)}`;

const start = async (options: BunAdapterOptions = {}): Promise<RunningApp> =>
  RunningApp.start(
    await NestFactory.create(AppModule, new BunAdapter(options), {
      logger: false,
    }),
  );

describe('HTTP / Query strings', () => {
  it.each([
    ['?breed=Siamese', { breed: 'Siamese' }],
    ['?toy=ball&toy=mouse', { toy: ['ball', 'mouse'] }],
    ['?owner[name]=Ann', { 'owner[name]': 'Ann' }],
    ['?toy[]=ball&toy[]=mouse', { 'toy[]': ['ball', 'mouse'] }],
    ['?indoor', { indoor: '' }],
  ])('reads %s flat by default', async (query, value) => {
    await using app = await start();

    expect(await (await app.fetch(`/cats${query}`)).json()).toEqual(value);
  });

  it('nests with qs', async () => {
    await using app = await RunningExample.start('http/query-strings/main.ts');

    const ask = async (query: string): Promise<unknown> =>
      (await app.fetch(`/cats${query}`)).json();

    expect(await ask('?owner[name]=Ann')).toEqual({ owner: { name: 'Ann' } });
    expect(await ask('?toy[]=ball&toy[]=mouse')).toEqual({
      toy: ['ball', 'mouse'],
    });
    expect(await ask('?name[$ne]=Tom')).toEqual({ name: { $ne: 'Tom' } });
    expect(await ask('?__proto__[a]=1')).toEqual({});
    expect(await ask('?a[b][c][d][e][f][g]=1')).toHaveProperty('a.b.c.d.e.f', {
      '[g]': '1',
    });
    expect(await ask(repeat(1000))).toEqual({ toy: expect.any(Array) });
  });

  it('gets an object for more than 20 values without arrayLimit', async () => {
    await using app = await start({
      querystringParser: (query) => qs.parse(query),
    });

    const ask = async (count: number): Promise<unknown> =>
      (await app.fetch(`/cats${repeat(count)}`)).json();

    expect(await ask(20)).toEqual({ toy: expect.any(Array) });
    expect(await ask(21)).not.toEqual({ toy: expect.any(Array) });
  });

  it('answers 400 when the parser refuses the query', async () => {
    await using app = await start({
      querystringParser: (query) =>
        qs.parse(query, { depth: 1, strictDepth: true }),
    });

    expect((await app.fetch('/cats?a[b][c][d]=1')).status).toBe(400);
  });
});
