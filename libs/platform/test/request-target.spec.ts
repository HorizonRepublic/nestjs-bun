import { Controller, Get, HttpStatus, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '../src/adapters/bun.adapter.ts';
import type { BunHttpRequest, BunHttpResponse, NestBunApplication } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';
import { RawHttp } from '../src/testing/raw-http.ts';
import type { NextFunction } from '../src/types/route.ts';

@Controller()
class TargetsController {
  @Get('at@:user')
  public find(): string {
    return 'found';
  }
}

@Module({ controllers: [TargetsController] })
class TargetsModule {}

// Each target is sent as is; a client library would normalize it
describe('Request targets on BunAdapter', () => {
  let app: NestBunApplication;
  let seen: string[];

  const send = async (method: string, target: string): Promise<number> => {
    const { port } = new URL(await app.getUrl());

    return RawHttp.readStatus(
      await RawHttp.send(
        Number(port),
        `${method} ${target} HTTP/1.1\r\nHost: a\r\nConnection: close\r\n\r\n`,
      ),
    );
  };

  beforeEach(async () => {
    seen = [];

    app = await NestFactory.create<NestBunApplication>(TargetsModule, new BunAdapter(), {
      logger: false,
    });

    app.use((incoming: BunHttpRequest, _response: unknown, next: NextFunction) => {
      seen.push(incoming.url);
      next();
    });

    app.use(['/internal', '/at@admin'], (_incoming: unknown, response: BunHttpResponse) => {
      response.statusCode = HttpStatus.UNAUTHORIZED;
      response.end();
    });

    await app.listen(0, Loopback.host);
  });

  afterEach(async () => {
    await app.close();
  });

  // A proxy that checks the raw path would let these through
  it.each([
    '/public/../internal',
    '/public/%2e%2e/internal',
    '/public/./../internal',
    String.raw`/public\..\internal`,
    '//internal',
    '//',
    '/public//../internal',
    '/public//%2e%2e/internal',
    '/public///internal',
    '/a//internal//b',
  ])('shows no middleware the target %s, which is not what it matches', async (target) => {
    expect(await send('GET', target)).toBe(HttpStatus.NOT_FOUND);
    expect(seen).toEqual([]);
  });

  it('runs middleware for the target it matches', async () => {
    expect(await send('GET', '/internal/x')).toBe(HttpStatus.UNAUTHORIZED);
    expect(seen).toEqual(['/internal/x']);
  });

  it.each([
    ['/at@admin', HttpStatus.UNAUTHORIZED],
    ['/at@%61dmin', HttpStatus.UNAUTHORIZED],
    ['/at%40admin', HttpStatus.UNAUTHORIZED],
    ['/at@guest', HttpStatus.OK],
    ['/internal//', HttpStatus.UNAUTHORIZED],
    ['/internal//x', HttpStatus.UNAUTHORIZED],
  ])('leads no spelling of a path past its middleware: %s', async (target, status) => {
    expect(await send('GET', target)).toBe(status);
  });

  it.each(['internal:80', '/internal', '*'])('shows no middleware CONNECT %s', async (target) => {
    // When
    await send('CONNECT', target);

    // Then
    expect(seen).toEqual([]);
  });
});
