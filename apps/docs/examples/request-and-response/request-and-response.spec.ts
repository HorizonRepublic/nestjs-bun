import {
  Controller,
  Get,
  Module,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import session from 'express-session';

import {
  BunAdapter,
  BunHttpRequest,
  BunHttpResponse,
} from '@nestjs-bun/platform';

import { RunningApp } from '../support/running-app.ts';
import { AgentController } from './agent.controller.ts';
import { CatsController } from './cats.controller.ts';
import { OwnerGuard } from './owner.guard.ts';

@Controller()
class ProbeController {
  @Get('owner')
  @UseGuards(OwnerGuard)
  showOwner(@Req() request: BunHttpRequest) {
    return request.owner;
  }

  @Get('visits')
  countVisits(@Req() { session }: BunHttpRequest) {
    session.visits = (session.visits ?? 0) + 1;

    return { visits: session.visits };
  }

  @Post('body')
  readBody(@Req() request: BunHttpRequest) {
    return {
      body: request.body,
      isJson: request.is('json'),
      used: request.webRequest.bodyUsed,
      type: request.webRequest.headers.get('content-type'),
    };
  }

  @Get('message')
  setMessage(@Res() response: BunHttpResponse) {
    response.statusMessage = 'Meow';
    response.status(202).send('ok');
  }

  @Get('end')
  end(@Res() response: BunHttpResponse) {
    response.end('<b>x</b>');
  }

  @Get('text')
  text() {
    return '<b>x</b>';
  }

  @Get('raw')
  raw() {
    return new Response('x');
  }

  @Get('unknown-status/:status')
  sendUnknown(@Param('status') status: string, @Res() response: BunHttpResponse) {
    response.status(Number(status)).send('x');
  }

  @Get('ended-twice')
  endTwice(@Res() response: BunHttpResponse) {
    response.send('once');
    response.end('twice');
  }

  @Get('twice')
  twice(@Res() response: BunHttpResponse) {
    response.send('once');

    try {
      response.set('x-late', '1');
    } catch (error) {
      errors.push(error);
    }
  }
}

const errors: unknown[] = [];

@Module({ controllers: [AgentController, CatsController, ProbeController] })
class AppModule {}

describe('Request and response', () => {
  let app: RunningApp;

  beforeAll(async () => {
    const nest = await NestFactory.create(AppModule, new BunAdapter(), {
      logger: false,
    });

    nest.use(
      session({ secret: 'cats', resave: false, saveUninitialized: false }),
    );
    app = await RunningApp.start(nest);
  });

  afterAll(async () => {
    await app[Symbol.asyncDispose]();
  });

  it('gives what the request holds', async () => {
    const response = await app.fetch('/agent', {
      headers: { 'user-agent': 'curl/8.7.1' },
    });

    expect(await response.json()).toEqual({
      path: '/agent',
      agent: 'curl/8.7.1',
    });
  });

  it('keeps the header of a handler that returns its value', async () => {
    const response = await app.fetch('/cats');

    expect(response.headers.get('cache-control')).toBe('max-age=60');
    expect(await response.json()).toEqual(['Tom', 'Mia']);
  });

  it('sends a whole answer', async () => {
    const response = await app.fetch('/cats/picture');

    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(await response.text()).toBe('<p>=^..^=</p>');
  });

  it('sets a cookie', async () => {
    const response = await app.fetch('/cats/favorite');

    expect(response.headers.getSetCookie()).toEqual([
      'favorite=Tom; Path=/; HttpOnly; Secure; SameSite=Lax',
    ]);
  });

  it('carries fields of the application and of middleware', async () => {
    expect(await (await app.fetch('/owner')).json()).toEqual({ name: 'Ann' });

    const first = await app.fetch('/visits');
    const cookie = first.headers.getSetCookie()[0]?.split(';')[0] ?? '';
    const second = await app.fetch('/visits', { headers: { cookie } });

    expect(await second.json()).toEqual({ visits: 2 });
  });

  it('shows the web request under it, whose body is read', async () => {
    const response = await app.fetch('/body', {
      method: 'POST',
      body: '{"a":1}',
      headers: { 'content-type': 'application/json' },
    });

    expect(await response.json()).toEqual({
      body: { a: 1 },
      isJson: 'json',
      used: true,
      type: 'application/json',
    });
  });

  it('sends the usual text of a status, and text as text', async () => {
    expect((await app.fetch('/message')).statusText).toBe('Accepted');
    expect((await app.fetch('/text')).headers.get('content-type')).toBe(
      'text/plain; charset=utf-8',
    );
    expect((await app.fetch('/end')).headers.get('content-type')).toStartWith(
      'text/plain',
    );
    expect((await app.fetch('/raw')).headers.get('content-type')).toBe(
      'application/octet-stream',
    );
  });

  it('refuses a header after the answer', async () => {
    await app.fetch('/twice');

    expect(errors).toEqual([
      expect.objectContaining({ name: 'ResponseAlreadySentError' }),
    ]);
  });

  it('has the members of the table for requests, and not those of Express alone', () => {
    const has =
      'get header is query path originalUrl url ip ips protocol secure hostname headers signal';
    const lacks = 'accepts acceptsLanguages host subdomains xhr fresh range';

    expect(
      has.split(' ').filter((name) => !(name in BunHttpRequest.prototype)),
    ).toEqual([]);
    expect(
      lacks.split(' ').filter((name) => name in BunHttpRequest.prototype),
    ).toEqual([]);
  });

  it('ignores a second end()', async () => {
    const response = await app.fetch('/ended-twice');

    expect([response.status, await response.text()]).toEqual([200, 'once']);
  });

  it.each([199, 600])('answers the status %d with a 500', async (status) => {
    expect((await app.fetch(`/unknown-status/${status}`)).status).toBe(500);
  });

  it('joins a header that was sent twice', async () => {
    const response = await app.fetch('/agent', {
      headers: [
        ['user-agent', 'a'],
        ['user-agent', 'b'],
      ],
    });

    expect(await response.json()).toMatchObject({ agent: 'a, b' });
  });

  it('has the members of the table for responses, and not those of Express alone', () => {
    const has =
      'status send json sendStatus sendFile redirect cookie clearCookie set header append get type locals';
    const lacks =
      'render download attachment location links vary jsonp format contentType';

    expect(
      has.split(' ').filter((name) => !(name in BunHttpResponse.prototype)),
    ).toEqual([]);
    expect(
      lacks.split(' ').filter((name) => name in BunHttpResponse.prototype),
    ).toEqual([]);
  });
});
