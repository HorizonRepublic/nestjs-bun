import { All, Controller, Delete, Get, HttpCode, Module, Param, Req, Res } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '../src/index.ts';
import type {
  BunHttpRequest,
  BunHttpResponse,
  CookieOptions,
  NestBunApplication,
} from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';
import { TestingRequest } from '../src/testing/testing-request.ts';
import type { NextFunction } from '../src/types/route.ts';

@Controller('cats')
class CatsController {
  @Get('object')
  public giveObject(): object {
    return { name: 'Tom' };
  }

  @Get('text')
  public giveText(): string {
    return 'Tom';
  }

  @Delete('object')
  @HttpCode(204)
  public remove(): void {}

  @All('any/:id')
  public tellAny(@Req() request: BunHttpRequest): unknown {
    return Object.keys(request.route?.methods ?? {});
  }

  @Get(':id')
  public tellRoute(@Req() request: BunHttpRequest, @Param('id') id: string): unknown {
    return { id, route: request.route };
  }

  @Get('cookies/set')
  public setCookies(@Res() response: BunHttpResponse): void {
    response.cookie('a', 1).cookie('b', { c: 2 }, { httpOnly: true }).send('ok');
  }
}

@Module({ controllers: [CatsController] })
class CatsModule {}

describe('The rest of the request and response API', () => {
  let adapter: BunAdapter;
  let app: NestBunApplication;

  const ask = async (path: string, init?: RequestInit): Promise<Response> => {
    if (!app.getHttpServer().listening) await app.listen(0, Loopback.host);

    return fetch(`${await app.getUrl()}${path}`, init);
  };

  beforeEach(async () => {
    adapter = new BunAdapter();

    app = await NestFactory.create<NestBunApplication>(CatsModule, adapter, {
      logger: false,
    });
  });

  afterEach(async () => {
    await app.close();
  });

  it('names the route a handler runs for, but none to middleware before it', async () => {
    // Given
    const seen: unknown[] = [];

    app.setGlobalPrefix('api');

    app.use((request: BunHttpRequest, _response: BunHttpResponse, next: NextFunction) => {
      seen.push(request.route);
      next();
    });

    // When
    const response = await ask('/api/cats/%31');

    // Then
    expect(await response.json()).toEqual({
      id: '1',
      route: { path: '/api/cats/:id', methods: { get: true } },
    });

    expect(seen).toEqual([undefined]);
  });

  it('lists every method for a route of all methods', async () => {
    expect(await (await ask('/cats/any/1')).json()).toEqual(
      expect.arrayContaining(['get', 'post', 'propfind']),
    );
  });

  it('names the next route after next()', async () => {
    // Given
    const seen: unknown[] = [];

    const note =
      (isLast: boolean) =>
      (request: BunHttpRequest, response: BunHttpResponse, next: NextFunction): void => {
        seen.push(request.route?.path);

        if (isLast) response.end();
        else next();
      };

    adapter.get('/x/:a', note(false));
    adapter.get('/x/{*rest}', note(true));

    // When
    await ask('/x/1');

    // Then
    expect(seen).toEqual(['/x/:a', '/x/{*rest}']);
  });

  it('lets a router written for Node set its own route', async () => {
    // Given
    app.use((request: BunHttpRequest, response: BunHttpResponse) => {
      request.route = { path: '/mine' };
      response.send(request.route);
    });

    // Then
    expect(await (await ask('/')).json()).toEqual({ path: '/mine' });
  });

  it('passes every body through the send() and json() that middleware replaced', async () => {
    // Given
    const sent: unknown[] = [];

    app.use((_request: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
      const send = response.send.bind(response);
      const json = response.json.bind(response);

      Object.assign(response, {
        send: (body: unknown) => {
          sent.push(body);

          return send(body);
        },
        json: (body: unknown) => json({ data: body }),
      });

      next();
    });

    // When
    const object = await ask('/cats/object');
    const text = await ask('/cats/text');
    const empty = await ask('/cats/object', { method: 'DELETE' });
    const missing = await ask('/missing');

    // Then
    expect(object.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(await object.json()).toEqual({ data: { name: 'Tom' } });
    expect(await text.text()).toBe('Tom');
    expect(empty.status).toBe(204);
    expect(await missing.json()).toMatchObject({ data: { statusCode: 404 } });

    expect(sent.slice(0, 3)).toEqual(['{"data":{"name":"Tom"}}', 'Tom', undefined]);
  });

  it('sets several cookies on one answer', async () => {
    // When
    const response = await ask('/cats/cookies/set');

    // Then
    expect(response.headers.getSetCookie()).toEqual([
      'a=1; Path=/',
      'b=j%3A%7B%22c%22%3A2%7D; Path=/; HttpOnly',
    ]);
  });
});

describe('request.is()', () => {
  it.each<[string, string[], string | false]>([
    ['application/json; charset=utf-8', ['json'], 'json'],
    ['application/json', ['html', '.json'], '.json'],
    ['application/vnd.api+json', ['json', '+json'], 'application/vnd.api+json'],
    ['TEXT/HTML', ['text/*'], 'text/html'],
    ['multipart/form-data; boundary=x', ['multipart'], 'multipart'],
    ['application/x-www-form-urlencoded', ['urlencoded'], 'urlencoded'],
    ['text/plain', [], 'text/plain'],
    ['text/plain', ['html', 'json'], false],
    ['application/octet-stream', ['nope'], false],
    ['application/octet-stream', ['bin'], 'bin'],
    ['application/json, text/html', ['json'], false],
    ['nonsense', ['*/*'], false],
    ['a/b', ['a/b/c', 'a'], false],
  ])('compares %s with %j', (contentType, types, expected) => {
    // Given
    const sut = TestingRequest.create(undefined, {
      'content-type': contentType,
      'content-length': '2',
    });

    // Then
    expect(sut.is(...types)).toBe(expected);
    expect(sut.is(types)).toBe(expected);
  });

  it('gives null without a body', () => {
    expect(TestingRequest.create(undefined, { 'content-type': 'text/html' }).is('html')).toBeNull();
  });
});

const write = (value: unknown, options?: CookieOptions, secret?: unknown): string | undefined => {
  const { res } = TestingRequest.create();

  Object.assign(res.req, { secret });
  res.cookie('sid', value, options);

  return [res.getHeader('set-cookie') ?? []].flat()[0];
};

describe('response.cookie()', () => {
  it.each<[unknown, CookieOptions, string]>([
    ['a b;\u00e9', {}, 'sid=a%20b%3B%C3%A9; Path=/'],
    [undefined, { path: '' }, 'sid=undefined'],
    [
      'v',
      { domain: '.x.test', path: '/a', secure: true, partitioned: true, sameSite: 'none' },
      'sid=v; Domain=.x.test; Path=/a; Secure; Partitioned; SameSite=None',
    ],
    ['v', { sameSite: true, priority: 'high' }, 'sid=v; Path=/; Priority=High; SameSite=Strict'],
    ['v', { expires: new Date(0) }, 'sid=v; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/'],
    ['v', { encode: (value): string => `${value}!` }, 'sid=v!; Path=/'],
  ])('writes %p with %p', (value, options, expected) => {
    expect(write(value, options)).toBe(expected);
  });

  it('counts maxAge in milliseconds, before expires', () => {
    // When
    const cookie = write('v', { maxAge: 90_500, expires: new Date(0) });

    // Then
    const [, date = ''] = /^sid=v; Max-Age=90; Expires=(.*); Path=\/$/.exec(cookie ?? '') ?? [];

    expect(Math.abs(Date.parse(date) - Date.now() - 90_500)).toBeLessThan(2000);
  });

  it('signs with the secret of cookie-parser, as the cookie-signature package does', () => {
    // Then: the signature is that of cookie-signature for "tobi" and "luna"
    expect(write('tobi', { signed: true }, 'luna')).toBe(
      `sid=${encodeURIComponent('s:tobi.nYcwgSi0D4RQd1cAGDja/ueD8mzjX1HasRcbhlXSvJs')}; Path=/`,
    );
  });

  it.each([undefined, '', 5])('sends no unsigned cookie when the secret is %p', (secret) => {
    expect(() => write('v', { signed: true }, secret)).toThrow('secret');
  });

  it.each<[string, CookieOptions]>([
    ['path', { path: '/a; Domain=evil.test' }],
    ['path', { path: '/a\r\nX: 1' }],
    ['domain', { domain: 'x;y' }],
    ['expires', { expires: new Date(Number.NaN) }],
    ['maxAge', { maxAge: Infinity }],
    ['maxAge', { maxAge: Number.NaN }],
    ['value', { encode: (): string => 'a; HttpOnly' }],
  ])('refuses a %s that would change the header', (part, options) => {
    expect(() => write('v', options)).toThrow(`The ${part} of a cookie`);
  });

  it.each(['', 'a b', 'a=b', 'a;b', 'a\r\n'])('refuses the name %j', (name) => {
    expect(() => TestingRequest.create().res.cookie(name, 'v')).toThrow('The name of a cookie');
  });

  it('expires a cookie with the path and domain it was set with', () => {
    // Given
    const { res } = TestingRequest.create();

    // When
    res.clearCookie('sid', { path: '/a', maxAge: 5000 });

    // Then
    expect([res.getHeader('set-cookie')].flat()).toEqual([
      'sid=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/a',
    ]);
  });
});
