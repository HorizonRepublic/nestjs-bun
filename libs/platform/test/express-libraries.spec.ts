// oxlint-disable-next-line no-restricted-imports -- as libraries for Express do
import { OutgoingMessage } from 'node:http';
import { createRequire } from 'node:module';

import { Controller, Get, Module, Param } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import type { BunHttpRequest, BunHttpResponse, NestBunApplication } from '../src/index.ts';
import { BunAdapter } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';
import type { NextFunction } from '../src/types/route.ts';

interface MountedRouter {
  (request: BunHttpRequest, response: BunHttpResponse, next: NextFunction): void;
  get(path: string, handler: (request: MountedRequest, response: BunHttpResponse) => void): void;
}

type MountedRequest = BunHttpRequest & { readonly baseUrl: string };

// It has no types of its own
const express: { Router(): MountedRouter } = createRequire(import.meta.url)('express');

const messageMethods: Record<string, unknown> = Object(OutgoingMessage.prototype);

@Controller()
class CatsController {
  @Get('cats/:id')
  public find(@Param('id') id: string): object {
    return { id };
  }
}

@Module({ controllers: [CatsController] })
class CatsModule {}

describe('Libraries for Express on BunAdapter', () => {
  let app: NestBunApplication;

  beforeEach(async () => {
    app = await NestFactory.create<NestBunApplication>(CatsModule, new BunAdapter(), {
      logger: false,
    });
  });

  afterEach(async () => {
    await app.close();
  });

  const start = async (): Promise<string> => {
    await app.listen(0, Loopback.host);

    return app.getUrl();
  };

  it('sets headers by the method of a message of Node, as "cookies" does', async () => {
    // Given
    app.use((_request: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
      Reflect.apply(Object(messageMethods['setHeader']), response, [
        'Set-Cookie',
        ['session=1; path=/', 'session.sig=2; path=/'],
      ]);

      next();
    });

    const origin = await start();

    // When
    const sut = await fetch(`${origin}/cats/7`);

    // Then
    expect(sut.headers.getSetCookie()).toEqual(['session=1; path=/', 'session.sig=2; path=/']);
    expect(await sut.json()).toEqual({ id: '7' });
  });

  it('mounts a router, which passes on what it does not know', async () => {
    // Given
    const router = express.Router();

    router.get('/hello/:name', ({ params, baseUrl }, response) => {
      response.status(202).json({ name: params['name'], baseUrl });
    });

    app.use('/cats', router);

    const origin = await start();

    // When
    const known = await fetch(`${origin}/cats/hello/Tom`);
    const unknown = await fetch(`${origin}/cats/7`);

    // Then
    expect([known.status, await known.json()]).toEqual([202, { name: 'Tom', baseUrl: '/cats' }]);
    expect(await unknown.json()).toEqual({ id: '7' });
  });

  it('gives integrations handle(), as the instance of NodeAdapter has it', () => {
    // Given
    const instance: unknown = new BunAdapter().getInstance();

    // Then
    expect(Reflect.get(Object(instance), 'handle')).toBe(instance);
  });
});
