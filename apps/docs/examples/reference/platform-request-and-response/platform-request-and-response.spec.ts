import { Controller, Get, Module, Post, Req, Res } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import {
  BunAdapter,
  BunHttpRequest,
  BunHttpResponse,
  InvalidCookieError,
  InvalidHeaderValueError,
  ResponseAlreadySentError,
} from '@nestjs-bun/platform';
import type {
  BunSendFileOptions,
  NestBunApplication,
} from '@nestjs-bun/platform';

import { RunningExample } from '../../support/running-example.ts';

type Act = (request: BunHttpRequest, response: BunHttpResponse) => unknown;

type Failure =
  | typeof Error
  | typeof InvalidCookieError
  | typeof InvalidHeaderValueError
  | typeof ResponseAlreadySentError;

let act: Act;

@Controller()
class ActController {
  @Get('act/:name')
  public read(
    @Req() request: BunHttpRequest,
    @Res() response: BunHttpResponse,
  ): unknown {
    return act(request, response);
  }

  @Post('act/:name')
  public write(
    @Req() request: BunHttpRequest,
    @Res() response: BunHttpResponse,
  ): unknown {
    return act(request, response);
  }
}

@Module({ controllers: [ActController] })
class ActModule {}

describe('Reference / platform, request and response', () => {
  let app: NestBunApplication;

  beforeAll(async () => {
    app = await NestFactory.create(ActModule, new BunAdapter(), {
      logger: false,
    });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('shows a controller that works', async () => {
    await using example = await RunningExample.start(
      'reference/platform-request-and-response/main.ts',
    );

    const response = await example.fetch('/cats/Tom');

    expect(await response.json()).toEqual({
      cat: 'Tom',
      visitor: expect.any(String),
    });

    expect(response.headers.get('set-cookie')).toMatch(
      /^lastCat=Tom; Max-Age=60; Expires=[^;]+; Path=\/; HttpOnly; Secure$/,
    );
  });

  it.each<[string, unknown, string | null, string]>([
    ['a text', 'meow', 'text/plain; charset=utf-8', 'meow'],
    ['an object', { a: 1 }, 'application/json; charset=utf-8', '{"a":1}'],
    ['a number', 5, 'application/json; charset=utf-8', '5'],
    ['a boolean', true, 'application/json; charset=utf-8', 'true'],
    ['bytes', Buffer.from('meow'), 'application/octet-stream', 'meow'],
    ['a Blob', new Blob(['meow'], { type: 'text/csv' }), 'text/csv', 'meow'],
    ['nothing', undefined, null, ''],
  ])('sends %s with its type', async (_what, body, type, text) => {
    act = (_request, response): unknown => response.send(body);

    const answer = await app.inject('/act/a');

    expect(answer.headers['content-type'] ?? null).toBe(type);
    expect(answer.body).toBe(text);
  });

  it('gives what the client has asked for', async () => {
    const seen: unknown[] = [];

    act = (request, response): void => {
      const {
        method,
        url,
        path,
        query,
        params,
        route,
        protocol,
        secure,
        hostname,
        ip,
        ips,
      } = request;

      seen.push({
        method,
        url,
        path,
        query,
        params,
        route,
        protocol,
        secure,
        hostname,
        ip,
        ips,
      });
      response.end();
    };

    await app.inject({
      url: '/act/T%C3%B6m?a=1&b[c]=2',
      headers: { host: 'cats.example:3000' },
    });

    expect(seen).toEqual([
      {
        method: 'GET',
        url: '/act/T%C3%B6m?a=1&b[c]=2',
        path: '/act/T\u00F6m',
        query: { a: '1', 'b[c]': '2' },
        params: { name: 'T\u00F6m' },
        route: { path: '/act/:name', methods: { get: true } },
        protocol: 'http',
        secure: false,
        hostname: 'cats.example',
        ip: '127.0.0.1',
        ips: [],
      },
    ]);
  });

  it('compares the type of a body', async () => {
    const seen: unknown[] = [];

    act = (request, response): void => {
      seen.push(
        request.is('html', 'json'),
        request.is('+json', 'application/*'),
        request.is('html'),
      );
      response.end();
    };

    await app.inject({ method: 'POST', url: '/act/a', payload: { a: 1 } });
    await app.inject('/act/a');

    expect(seen).toEqual(['json', 'application/json', false, null, null, null]);
  });

  it('has none of the members that the page calls missing', () => {
    const request = [
      'accepts',
      'fresh',
      'host',
      'range',
      'subdomains',
      'xhr',
      'cookies',
    ];

    const response = [
      'attachment',
      'download',
      'format',
      'jsonp',
      'links',
      'location',
      'render',
      'vary',
    ];

    expect(request.filter((name) => name in BunHttpRequest.prototype)).toEqual(
      [],
    );
    expect(response.filter((name) => name in BunHttpResponse.prototype)).toEqual(
      [],
    );
  });

  it.each<[string, Act, Failure]>([
    [
      'a second answer',
      (_, response): unknown => response.send('a').send('b'),
      ResponseAlreadySentError,
    ],
    [
      'a late header',
      (_, response): unknown => response.send('a').set('x-a', 'b'),
      ResponseAlreadySentError,
    ],
    [
      'a header with a line break',
      (_, response): unknown => response.set('x-a', 'a\nb'),
      InvalidHeaderValueError,
    ],
    [
      'a cookie for a wrong domain',
      (_, response): unknown => response.cookie('a', 'b', { domain: 'a;b' }),
      InvalidCookieError,
    ],
    [
      'a signed cookie without a secret',
      (_, response): unknown => response.cookie('a', 'b', { signed: true }),
      InvalidCookieError,
    ],
    ['a status of 99', (_, response): unknown => response.sendStatus(99), Error],
    [
      'a status of 600',
      (_, response): unknown => response.sendStatus(600),
      Error,
    ],
    ['trailers', (_, response): unknown => response.addTrailers({}), Error],
    [
      'a Response',
      (_, response): unknown => response.send(new Response('a')),
      Error,
    ],
  ])('throws for %s', async (_what, given, expected) => {
    const errors: unknown[] = [];

    act = (request, response): void => {
      try {
        given(request, response);
      } catch (error) {
        errors.push(error);
      }

      if (!response.headersSent) response.status(200).end();
    };

    await app.inject('/act/a');

    expect(errors).toEqual([expect.any(expected)]);
  });

  it.each<[string, string, BunSendFileOptions, number]>([
    ['a missing file', 'none.txt', {}, 404],
    ['a path out of the folder', '../main.ts', {}, 403],
    ['a hidden file', '.env', {}, 404],
    ['a hidden file with "deny"', '.env', { dotfiles: 'deny' }, 403],
    ['a null byte', 'a\0b', {}, 400],
  ])('refuses %s', async (_what, path, options, status) => {
    act = (_request, response): void => {
      response.sendFile(path, { root: import.meta.dir, ...options });
    };

    expect((await app.inject('/act/a')).statusCode).toBe(status);
  });

  it('sends a file with what lets a browser keep it', async () => {
    act = (_request, response): void => {
      response.sendFile('main.ts', { root: import.meta.dir });
    };

    expect((await app.inject('/act/a')).headers).toMatchObject({
      'accept-ranges': 'bytes',
      'cache-control': 'public, max-age=0',
      etag: expect.any(String),
      'last-modified': expect.any(String),
    });

    expect(
      (await app.inject({ url: '/act/a', headers: { range: 'bytes=999999-' } }))
        .statusCode,
    ).toBe(416);
    expect(
      (await app.inject({ url: '/act/a', headers: { 'if-match': '"x"' } }))
        .statusCode,
    ).toBe(412);
  });
});
