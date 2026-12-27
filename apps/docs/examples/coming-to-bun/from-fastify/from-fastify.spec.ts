import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { FastifyAdapter, RouteSchema } from '@nestjs/platform-fastify';

import { BunAdapter } from '@nestjs-bun/platform';

import type { RunningApp } from '../../support/running-app.ts';
import { RunningExample } from '../../support/running-example.ts';
import { Contract } from '../support/contract.ts';
import { serveOn } from '../support/serve-on.ts';

const folder = 'coming-to-bun/from-fastify';

@Controller('cats')
class CatsController {
  @Get('nobody')
  public findNobody(): null {
    return null;
  }

  @Get(':name')
  public findOne(@Param('name') name: string): string {
    return name;
  }

  @Post()
  public create(@Body() cat: unknown): object {
    return { type: typeof cat };
  }
}

const catSchema = {
  type: 'object',
  required: ['name'],
  properties: { name: { type: 'string' } },
};

@Controller('cats')
class SchemaController {
  @Get('photos/*')
  public showPhoto(@Param('*') path: string | undefined): object {
    return { path: path ?? 'nothing' };
  }

  @Get(':name')
  @RouteSchema({ response: { 200: catSchema } })
  public findOne(@Param('name') name: string): object {
    return { name, ownerEmail: 'ann@example.com' };
  }

  @Post()
  @RouteSchema({ body: catSchema })
  public create(): string {
    return 'created';
  }
}

type Outcomes = Record<'fastify' | 'bun', unknown>;

const onBoth = async (
  ask: (app: RunningApp) => Promise<unknown>,
): Promise<Outcomes> => {
  await using fastify = await serveOn(new FastifyAdapter(), CatsController);
  await using bun = await serveOn(new BunAdapter(), CatsController);

  return { fastify: await ask(fastify), bun: await ask(bun) };
};

const post = async (type: string, body: string): Promise<Outcomes> =>
  onBoth(async (app) => {
    const headers = { 'Content-Type': type };
    const response = await app.fetch('/cats', { method: 'POST', headers, body });

    return response.status === 201 ? response.json() : response.status;
  });

const askForSchemas = async (app: RunningApp): Promise<unknown[]> => [
  await (await app.fetch('/cats/Tom')).json(),
  (await app.fetch('/cats', { method: 'POST' })).status,
  await (await app.fetch('/cats/photos/a/b')).json(),
];

describe('Coming to Bun / From Fastify', () => {
  it.each(['fastify/on-any-port.ts', 'main.ts'])(
    'keeps the contract with %s',
    async (main) => {
      await using app = await RunningExample.start(`${folder}/${main}`);

      const report = await Contract.run('./from-fastify/contract.ts', app.url);

      expect(report).toContain('5 pass');
      expect(report).toContain('0 fail');
    },
  );

  it('does not look at the schemas and wildcards of Fastify', async () => {
    await using fastify = await serveOn(new FastifyAdapter(), SchemaController);
    await using bun = await serveOn(new BunAdapter(), SchemaController);

    expect(await askForSchemas(fastify)).toEqual([
      { name: 'Tom' },
      400,
      { path: 'a/b' },
    ]);

    expect(await askForSchemas(bun)).toEqual([
      { name: 'Tom', ownerEmail: 'ann@example.com' },
      201,
      { path: 'nothing' },
    ]);
  });

  it('takes smaller bodies', async () => {
    const body = JSON.stringify({ name: 'a'.repeat(200 * 1024) });

    expect(await post('application/json', body)).toEqual({
      fastify: { type: 'object' },
      bun: 413,
    });
  });

  it('parses JSON and forms only', async () => {
    expect(await post('text/plain', 'Tom')).toEqual({
      fastify: { type: 'string' },
      bun: { type: 'undefined' },
    });
  });

  it('answers a path with a slash at its end', async () => {
    expect(
      await onBoth(async (app) => (await app.fetch('/cats/Tom/')).status),
    ).toEqual({
      fastify: 404,
      bun: 200,
    });
  });

  it('sends an empty body for null', async () => {
    expect(
      await onBoth(async (app) => (await app.fetch('/cats/nobody')).text()),
    ).toEqual({
      fastify: 'null',
      bun: '',
    });
  });
});
