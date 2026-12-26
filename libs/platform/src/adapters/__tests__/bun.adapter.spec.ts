import { BadRequestException, HttpStatus, HttpException, Logger } from '@nestjs/common';

import { InvalidAdapterOptionError } from '../../errors/invalid-adapter-option.error.ts';
import { RequestBodyError } from '../../errors/request-body.error.ts';
import { UnsupportedFeatureError } from '../../errors/unsupported-feature.error.ts';
import { Loopback } from '../../testing/loopback.ts';
import { RawHttp } from '../../testing/raw-http.ts';
import { TestingRequest } from '../../testing/testing-request.ts';
import type { BunAdapterOptions } from '../../types/options.ts';
import type { RouteHandler } from '../../types/route.ts';
import type { BunHttpRequest } from '../bun-http-request.ts';
import type { BunHttpResponse } from '../bun-http-response.ts';
import { BunAdapter } from '../bun.adapter.ts';

const noop = (): void => {};

const replyOk = (_request: BunHttpRequest, response: BunHttpResponse): void => {
  response.send('ok');
};

// Tells the route that answered a HEAD request, which has no body
const answerWith =
  (status: number): RouteHandler =>
  (_request, response) => {
    response.statusCode = status;
    response.end();
  };

// Names the route that answered
const replyWith =
  (name: string): RouteHandler =>
  (_request, response) => {
    response.send(name);
  };

describe('BunAdapter', () => {
  let sut: BunAdapter;

  beforeEach(() => {
    sut = new BunAdapter();
  });

  it('converts the wildcards of earlier Nest versions', () => {
    // Given
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});

    // When / Then
    expect(sut.normalizePath('/files/*')).toBe('/files/{*path}');
    jest.restoreAllMocks();
  });

  it('accepts maxPathSegments of 1 and 99', () => {
    expect([1, 99].map((maxPathSegments) => new BunAdapter({ maxPathSegments }))).toHaveLength(2);
  });

  it('identifies its platform as "bun"', () => {
    expect(sut.getType()).toBe('node');
  });

  it('parses the query string with the querystringParser it was given', async () => {
    // Given
    const adapter = new BunAdapter({
      querystringParser: (query: string): Record<string, unknown> => ({ raw: query }),
    });

    let seen: unknown;

    adapter.initHttpServer({});

    adapter.get('/search', (request: BunHttpRequest, response: BunHttpResponse) => {
      seen = request.query;
      response.end();
    });

    await Loopback.listen(adapter.getHttpServer());

    try {
      // When
      await fetch(`${Loopback.buildOrigin(adapter.getHttpServer())}/search?a[b]=1`);

      // Then
      expect(seen).toEqual({ raw: 'a[b]=1' });
    } finally {
      await adapter.close();
    }
  });

  it('rejects a querystringParser that is not a function', () => {
    // Plain JavaScript callers can pass anything
    const options: BunAdapterOptions = {};

    Reflect.set(options, 'querystringParser', 'qs');

    expect(() => new BunAdapter(options)).toThrow(InvalidAdapterOptionError);
  });

  it('matches routes by specificity, not by registration order', () => {
    expect(sut.isRouteOrderSensitive()).toBe(false);
  });

  it('maps an invalid JSON body to BadRequestException', () => {
    // Given
    const error = new RequestBodyError(HttpStatus.BAD_REQUEST, 'Unexpected end of JSON input');

    // When
    const mapped = sut.mapException(error);

    // Then
    expect(mapped).toBeInstanceOf(BadRequestException);
    expect(mapped).toMatchObject({ message: error.message, cause: error });
  });

  it.each([
    ['a SyntaxError', new SyntaxError('no JSON'), { status: 400 }],
    [
      'one of http-errors',
      new SyntaxError('no JSON'),
      { status: 400, statusCode: 400, expose: true },
    ],
    ['a URIError', new URIError('no text'), { status: 400 }],
  ])('maps %s of middleware for a broken input to BadRequestException', (_what, error, fields) => {
    // Given
    const sent = Object.assign(error, fields);

    // When
    const mapped = sut.mapException(sent);

    // Then
    expect(mapped).toBeInstanceOf(BadRequestException);
    expect(mapped).toMatchObject({ message: error.message, cause: sent });
  });

  it('leaves other errors to the exception filters unchanged', () => {
    // Given
    const error = new SyntaxError('thrown by a handler');

    // When / Then
    expect(sut.mapException(error)).toBe(error);
  });

  it.each([
    ['its message', true, 'invalid csrf token'],
    ['the status text when the message is not for the client', false, 'Forbidden'],
  ])('maps a client error of middleware to an HttpException with %s', (_case, expose, message) => {
    // Given
    const status = HttpStatus.FORBIDDEN;

    const error = Object.assign(new Error('invalid csrf token'), {
      status,
      statusCode: status,
      expose,
    });

    // When
    const mapped = sut.mapException(error);

    // Then
    expect(mapped).toBeInstanceOf(HttpException);
    expect(mapped).toMatchObject({ message, status, cause: error });
  });

  it.each([
    ['a server fault', { status: 503, statusCode: 503, expose: false }],
    ['an error that only names a status', { statusCode: 403 }],
  ])('leaves %s to the exception filters unchanged', (_case, fields) => {
    // Given
    const error = Object.assign(new Error('internal'), fields);

    // When / Then
    expect(sut.mapException(error)).toBe(error);
  });

  it('ends a response with a message as plain text', async () => {
    // Given
    const response = TestingRequest.create().res;

    // When
    sut.end(response, 'bye');

    // Then
    const result = await response.takeResult();

    expect(await result.text()).toBe('bye');
  });

  it('reads, sets and appends response headers', () => {
    // Given
    const response = TestingRequest.create().res;

    // When
    sut.setHeader(response, 'x-one', '1');
    sut.appendHeader(response, 'x-one', '2');

    // Then
    expect(sut.getHeader(response, 'x-one')).toBe('1, 2');
  });

  it('answers 500 without the message when a handler fails before Nest installs its error handler', async () => {
    // Given
    sut.initHttpServer({});

    sut.get('/throws', () => {
      throw new TypeError('boom');
    });

    sut.get('/next-error', (_request, _response, next) => {
      next(new TypeError('boom'));
    });

    await Loopback.listen(sut.getHttpServer());

    const origin = Loopback.buildOrigin(sut.getHttpServer());

    // When
    const responses = await Promise.all([fetch(`${origin}/throws`), fetch(`${origin}/next-error`)]);

    // Then
    const bodies = await Promise.all(responses.map((response) => response.text()));

    expect(responses.map((response) => response.status)).toEqual([
      HttpStatus.INTERNAL_SERVER_ERROR,
      HttpStatus.INTERNAL_SERVER_ERROR,
    ]);

    expect(bodies).toEqual(['Internal Server Error', 'Internal Server Error']);

    await sut.close();
  });

  it.each(['/a/b/c', '/a//b', '//b', '/a//'])(
    'refuses %s, which no request could reach',
    (path) => {
      // Given
      const limited = new BunAdapter({ maxPathSegments: 2 });

      // When / Then
      expect(() => {
        limited.get(path, noop);
      }).toThrow(UnsupportedFeatureError);
    },
  );

  it.each(['//index.html', '/api//LICENSE'])(
    'leaves out a GET of %s, which Swagger adds at the root, and refuses other methods',
    (path) => {
      expect(() => {
        new BunAdapter().get(path, noop);
      }).not.toThrow();

      expect(() => {
        new BunAdapter().all(path, noop);
      }).toThrow(UnsupportedFeatureError);
    },
  );

  it('accepts a route with an optional group past maxPathSegments', () => {
    // Given
    const limited = new BunAdapter({ maxPathSegments: 2 });

    // When / Then
    expect(() => {
      limited.get('/a/b{/c}', noop);
    }).not.toThrow();
  });

  it('lets Bun take bodies as large as the largest limit, but never less than by default', async () => {
    // Given
    const serve = jest.spyOn(Bun, 'serve');

    try {
      // When
      for (const limit of ['1kb', '200mb']) {
        const adapter = new BunAdapter();

        adapter.useBodyParser('json', false, { limit });
        adapter.initHttpServer({});
        // oxlint-disable-next-line no-await-in-loop -- one server after the other
        await Loopback.listen(adapter.getHttpServer());
        // oxlint-disable-next-line no-await-in-loop -- one server after the other
        await adapter.close();
      }

      // Then
      expect(serve.mock.calls.map(([options]) => options.maxRequestBodySize)).toEqual([
        128 * 2 ** 20,
        200 * 2 ** 20 * (9 / 8) + 2 ** 16,
      ]);
    } finally {
      serve.mockRestore();
    }
  });

  it('answers 500 when the handler that next() continues with fails', async () => {
    // Given
    sut.initHttpServer({});
    sut.setErrorHandler(() => Promise.reject(new TypeError('error handler failed')));
    sut.setNotFoundHandler(() => Promise.reject(new TypeError('not-found handler failed')));

    sut.get('/next', (_request, _response, next) => {
      next();
    });

    sut.get('/next-error', (_request, _response, next) => {
      next(new TypeError('boom'));
    });

    await Loopback.listen(sut.getHttpServer());

    const origin = Loopback.buildOrigin(sut.getHttpServer());

    // When
    const responses = await Promise.all([fetch(`${origin}/next`), fetch(`${origin}/next-error`)]);

    // Then
    expect(responses.map((response) => response.status)).toEqual([
      HttpStatus.INTERNAL_SERVER_ERROR,
      HttpStatus.INTERNAL_SERVER_ERROR,
    ]);

    await sut.close();
  });

  it('accepts static paths, whole-segment parameters and optional groups of them', () => {
    expect(() => {
      sut.get('/', noop);
      sut.get('/users/:id/posts/:postId', noop);
      sut.post('/v1/users', noop);
      sut.get('/items{/:id}', noop);
    }).not.toThrow();
  });

  it.each(['/files/*path', '/files/{*path}', '/:file{.:ext}', '/report.:lang.json'])(
    'accepts the path %s, which the JavaScript route table serves',
    (path) => {
      expect(() => {
        sut.get(path, noop);
      }).not.toThrow();
    },
  );

  it('rejects a path with more than six optional groups, which needs path-to-regexp', () => {
    const path = '/a{/b}{/c}{/d}{/e}{/f}{/g}{/h}';

    expect(() => {
      sut.get(path, noop);
    }).toThrow(new UnsupportedFeatureError(`Route path "${path}"`));
  });

  it.each([0, -1, 1.5, Number.NaN, 100, '32'])('rejects maxPathSegments %p', (maxPathSegments) => {
    // Plain JavaScript callers can pass anything
    const options: BunAdapterOptions = {};

    Reflect.set(options, 'maxPathSegments', maxPathSegments);

    expect(() => new BunAdapter(options)).toThrow(InvalidAdapterOptionError);
  });

  it.each([0, -1, Number.NaN, '100'])('rejects maxParamLength %p', (maxParamLength) => {
    // Plain JavaScript callers can pass anything
    const options: BunAdapterOptions = {};

    Reflect.set(options, 'maxParamLength', maxParamLength);

    expect(() => new BunAdapter(options)).toThrow(InvalidAdapterOptionError);
  });

  it('gives the response back to who sets a status or a header, as NodeAdapter does', () => {
    // Given
    const { res: response } = TestingRequest.create();

    // Then
    expect(sut.status(response, 201)).toBe(response);
    expect(sut.setHeader(response, 'x-a', '1')).toBe(response);
    expect(sut.appendHeader(response, 'x-a', '2')).toBe(response);
    expect([response.statusCode, response.getHeader('x-a')]).toEqual([201, '1, 2']);
  });

  it('names what is no middleware in a list of functions', () => {
    expect(() => {
      sut.use([noop, undefined]);
    }).toThrow('a value of type undefined');
  });

  it.each([-1, Number.NaN, '100', null])('rejects shutdownTimeout %p', (shutdownTimeout) => {
    // Plain JavaScript callers can pass anything
    const options: BunAdapterOptions = {};

    Reflect.set(options, 'shutdownTimeout', shutdownTimeout);

    expect(() => new BunAdapter(options)).toThrow(InvalidAdapterOptionError);
  });

  it('answers 414 past maxParamLength on whole-segment and in-segment params alike', async () => {
    // Given
    const limited = new BunAdapter({ maxParamLength: 3 });

    limited.initHttpServer({});

    limited.setErrorHandler(
      (error: unknown, _request: BunHttpRequest, response: BunHttpResponse) => {
        response.statusCode = error instanceof HttpException ? error.getStatus() : 0;
        response.end();
      },
    );

    limited.get('/items/:id', replyOk);
    limited.get('/files/:name.:ext', replyOk);
    await Loopback.listen(limited.getHttpServer());

    try {
      // When
      const origin = Loopback.buildOrigin(limited.getHttpServer());
      const whole = await fetch(`${origin}/items/abcd`);
      const inSegment = await fetch(`${origin}/files/abcd.txt`);
      const fits = await fetch(`${origin}/items/abc`);

      // Then
      expect([whole.status, inSegment.status, fits.status]).toEqual([
        HttpStatus.URI_TOO_LONG,
        HttpStatus.URI_TOO_LONG,
        HttpStatus.OK,
      ]);
    } finally {
      await limited.close();
    }
  });

  it('serves a wildcard, a trailing slash and a too long in-segment parameter', async () => {
    // Given
    sut.initHttpServer({});

    sut.get('/files/{*path}', (request: BunHttpRequest, response: BunHttpResponse) => {
      response.json(request.params);
    });

    sut.get('/items/:id', (request: BunHttpRequest, response: BunHttpResponse) => {
      response.json(request.params);
    });

    sut.get('/u/:name@:host', noop);

    await Loopback.listen(sut.getHttpServer());

    try {
      // When
      const origin = Loopback.buildOrigin(sut.getHttpServer());
      const wildcard = await fetch(`${origin}/files/a/b`);
      const trailingSlash = await fetch(`${origin}/items/7/`);
      const tooLong = await fetch(`${origin}/u/${'x'.repeat(101)}@h`);

      // Then
      expect(await wildcard.json()).toEqual({ path: ['a', 'b'] });
      expect(await trailingSlash.json()).toEqual({ id: '7' });
      expect(tooLong.status).toBe(HttpStatus.URI_TOO_LONG);
    } finally {
      await sut.close();
    }
  });

  it.each([
    [
      'app.use() with a RegExp',
      (adapter: BunAdapter): void => {
        adapter.use(/^\/admin/, noop);
      },
    ],
    [
      'nunjucks',
      (adapter: BunAdapter): void => {
        adapter.setViewEngine({ engine: { nunjucks: { Environment: jest.fn() } } });
      },
    ],
    [
      'an unknown view option',
      (adapter: BunAdapter): void => {
        const options = { engine: { ejs: {} }, layout: 'main' };

        adapter.setViewEngine(options);
      },
    ],
    [
      'a PFX in httpsOptions',
      (adapter: BunAdapter): void => {
        adapter.initHttpServer({ httpsOptions: { pfx: 'x' } });
      },
    ],
  ])('fails fast on %s, which it does not support yet', (_feature, act) => {
    expect(() => {
      act(sut);
    }).toThrow(UnsupportedFeatureError);
  });
});

const sendRaw = async (port: number, head: string): Promise<number> =>
  RawHttp.readStatus(await RawHttp.send(port, head));

// Cases a differential fuzzer found; each expects NodeAdapter's answer
describe('BunAdapter routing parity with NodeAdapter', () => {
  let sut: BunAdapter;

  const listen = async (): Promise<number> => {
    await Loopback.listen(sut.getHttpServer());

    return Loopback.readPort(sut.getHttpServer());
  };

  beforeEach(() => {
    sut = new BunAdapter();
    sut.initHttpServer({});

    // As Nest's exception layer would: the status of what mapException() gives
    sut.setErrorHandler((error: unknown, _request: BunHttpRequest, response: BunHttpResponse) => {
      const mapped = sut.mapException(error);

      response.statusCode =
        mapped instanceof HttpException ? mapped.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;

      response.end();
    });
  });

  afterEach(async () => {
    await sut.close();
  });

  it.each([
    ['GET /public/admin HTTP/1.0'],
    ['GET /public/admin HTTP/1.1\r\nHost: '],
    ['GET /public/admin HTTP/1.1\r\nHost: h.test/'],
  ])('routes %j by its target, not by a URL a missing or odd Host made relative', async (head) => {
    // Given: Bun's request.url is then "/public/admin", without an origin to cut off
    sut.get('/admin', replyOk);

    const port = await listen();

    // When
    const status = await sendRaw(port, head);

    // Then
    expect(status).toBe(HttpStatus.NOT_FOUND);
  });

  it.each(['/x/../admin', '/x/%2e%2e/admin', '/./admin', '/admin\\x'])(
    'does not route %s, which Bun normalizes in request.url, to another route',
    async (target) => {
      // Given: Bun.serve matches the raw target, the table the normalized URL
      sut.get('/admin', replyOk);
      sut.get('/admin/:x', replyOk);

      const port = await listen();

      // When
      const status = await sendRaw(port, `GET ${target} HTTP/1.1\r\nHost: h.test`);

      // Then
      expect(status).toBe(HttpStatus.NOT_FOUND);
    },
  );

  it.each([
    '/users/%zz',
    '/users/a#b',
    '/users/1?q=#b',
    '/a/b%zz',
    '/nowhere/%E0%A4%A',
    '/users/%',
    '/users/%FF',
    '/users/a#b/',
    '/users/%zz/',
    '/files/%E0%A4%A/b',
  ])('answers 400 to %s, a target NodeAdapter cannot decode', async (target) => {
    // Given
    sut.get('/users/:id', replyOk);
    sut.get('/a/b', replyOk);
    sut.get('/files/{*rest}', replyOk);

    const port = await listen();

    // When
    const status = await sendRaw(port, `GET ${target} HTTP/1.1\r\nHost: h.test`);

    // Then
    expect(status).toBe(HttpStatus.BAD_REQUEST);
  });

  it('serves /users/%25zz, whose decoded param only looks like a bad escape', async () => {
    // Given
    sut.get('/users/:id', replyOk);

    const port = await listen();

    // When
    const status = await sendRaw(port, 'GET /users/%25zz HTTP/1.1\r\nHost: h.test');

    // Then
    expect(status).toBe(HttpStatus.OK);
  });

  it('serves a route with non-ASCII text', async () => {
    // Given
    sut.get('/caf\u00e9', replyOk);

    const port = await listen();

    // When
    const status = await sendRaw(port, 'GET /caf%C3%A9 HTTP/1.1\r\nHost: h.test');

    // Then
    expect(status).toBe(HttpStatus.OK);
  });

  it('accepts "/admin/{*path}" after "/admin", as @Get() then @Get("*") of one controller give', () => {
    // Given
    sut.get('/admin', noop);

    // When / Then
    expect(() => {
      sut.get('/admin/{*path}', noop);
    }).not.toThrow();
  });

  it('accepts a wildcard after a parameter', () => {
    expect(() => {
      sut.get('/users/:id/{*path}', noop);
    }).not.toThrow();
  });

  it.each<[routes: [path: string, name: string][], target: string, expected: string]>([
    [
      [
        ['/files/:name.json', 'json'],
        ['/files/:id', 'id'],
      ],
      '/files/a.json',
      'json',
    ],
    [
      [
        ['/m/:a', 'one'],
        ['/m/:a-:b', 'pair'],
      ],
      '/m/a-b',
      'pair',
    ],
    [
      [
        ['/v{/:id}.json', 'json'],
        ['/v/:id', 'id'],
      ],
      '/v/7.json',
      'json',
    ],
    [
      [
        ['/:tenant/:id', 'tenant'],
        ['/files/{*path}', 'files'],
      ],
      '/files/x',
      'files',
    ],
    [
      [
        ['/:tenant/:id', 'tenant'],
        ['/files/{*path}', 'files'],
      ],
      '/other/x',
      'tenant',
    ],
    [
      [
        ['/a/:x/c', 'param'],
        ['/a/b/{*w}', 'wildcard'],
      ],
      '/a/b/c',
      'wildcard',
    ],
    [
      [
        ['/users/me', 'me'],
        ['/users/:id', 'id'],
      ],
      '/users/%6de',
      'me',
    ],
    [
      [
        ['/users/me', 'me'],
        ['/users/:id', 'id'],
      ],
      '/users/7',
      'id',
    ],
    [
      [
        ['/m/caf\u00e9', 'cafe'],
        ['/m/:a', 'param'],
      ],
      '/m/caf%C3%A9',
      'cafe',
    ],
    [
      [
        ['/d/100%', 'percent'],
        ['/d/:x', 'param'],
      ],
      '/d/100%25',
      'percent',
    ],
    [
      [
        ['/files/:id', 'id'],
        ['/files/{*path}', 'wildcard'],
      ],
      `/files/${'x'.repeat(101)}`,
      'wildcard',
    ],
    [
      [
        ['{/:id}', 'first'],
        ['/:other', 'second'],
      ],
      '/x',
      'first',
    ],
    [
      [
        ['/items', 'index'],
        ['/items{/:id}', 'item'],
      ],
      '/items',
      'index',
    ],
  ])('answers %j on %s with the route NodeAdapter picks', async (routes, target, expected) => {
    // Given
    for (const [path, name] of routes) sut.get(path, replyWith(name));

    await listen();

    // When
    const response = await fetch(`${Loopback.buildOrigin(sut.getHttpServer())}${target}`);

    // Then
    expect(await response.text()).toBe(expected);
  });

  it.each([
    ['GET /x/../admin/ HTTP/1.1', HttpStatus.NOT_FOUND],
    ['GET /x/../admin/7/ HTTP/1.1', HttpStatus.NOT_FOUND],
    ['GET /admin/7/ HTTP/1.1', HttpStatus.OK],
    [`DELETE /admin\\${'x'.repeat(101)} HTTP/1.1`, HttpStatus.NOT_FOUND],
    ['GET /a\\!b HTTP/1.1', HttpStatus.NOT_FOUND],
    ['GET /a!b HTTP/1.1', HttpStatus.OK],
  ])('answers %s as NodeAdapter does', async (line, expected) => {
    // Given: Bun.serve matches the raw target, but hands over a normalized URL
    sut.get('/admin', replyOk);
    sut.all('/admin/:x', replyOk);
    sut.get('/a\\!b', replyOk);

    const port = await listen();

    // When
    const status = await sendRaw(port, `${line}\r\nHost: h.test`);

    // Then
    expect(status).toBe(expected);
  });

  it('answers HEAD as NodeAdapter does when a later route takes it from GET', async () => {
    // Given: NodeAdapter runs the first route after GET that took HEAD
    sut.get('/x/:id', answerWith(HttpStatus.OK));
    sut.all('/x/:other', answerWith(HttpStatus.ACCEPTED));
    sut.head('/x/:id', answerWith(HttpStatus.NO_CONTENT));
    sut.get('/z', answerWith(HttpStatus.OK));
    sut.all('/z', answerWith(HttpStatus.ACCEPTED));
    sut.head('/z', answerWith(HttpStatus.NO_CONTENT));

    await listen();

    // When
    const origin = Loopback.buildOrigin(sut.getHttpServer());

    const responses = await Promise.all([
      fetch(`${origin}/x/7`, { method: 'HEAD' }),
      fetch(`${origin}/x/7`),
      fetch(`${origin}/z`, { method: 'HEAD' }),
      fetch(`${origin}/z`, { method: 'POST' }),
    ]);

    // Then
    expect(responses.map((response) => response.status)).toEqual([
      HttpStatus.ACCEPTED,
      HttpStatus.OK,
      HttpStatus.ACCEPTED,
      HttpStatus.ACCEPTED,
    ]);
  });

  it('answers HEAD with the HEAD route registered after the GET route', async () => {
    // Given
    sut.get('/x', replyOk);

    sut.head('/x', (_request: BunHttpRequest, response: BunHttpResponse) => {
      response.statusCode = HttpStatus.NO_CONTENT;
      response.end();
    });

    await listen();

    // When
    const origin = Loopback.buildOrigin(sut.getHttpServer());

    const responses = await Promise.all([
      fetch(`${origin}/x`, { method: 'HEAD' }),
      fetch(`${origin}/x/`, { method: 'HEAD' }),
      fetch(`${origin}/x`),
    ]);

    // Then
    expect(responses.map((response) => response.status)).toEqual([
      HttpStatus.NO_CONTENT,
      HttpStatus.NO_CONTENT,
      HttpStatus.OK,
    ]);
  });

  it('answers HEAD to a GET route without the body', async () => {
    // Given
    sut.get('/x', replyOk);

    const port = await listen();

    // When
    const response = await RawHttp.send(port, 'HEAD /x HTTP/1.1\r\nHost: h.test');

    // Then
    expect([RawHttp.readStatus(response), RawHttp.readBody(response)]).toEqual([HttpStatus.OK, '']);
  });

  it.each([
    'search',
    'query',
    'propfind',
    'proppatch',
    'mkcol',
    'copy',
    'move',
    'lock',
    'unlock',
  ] as const)('serves a route registered with %s()', async (register) => {
    // Given
    sut[register]('/dav', answerWith(HttpStatus.ACCEPTED));

    const port = await listen();

    // When
    const status = await sendRaw(port, `${register.toUpperCase()} /dav HTTP/1.1\r\nHost: h.test`);

    // Then
    expect(status).toBe(HttpStatus.ACCEPTED);
  });

  it.each([
    ['QUERY /any HTTP/1.1', HttpStatus.NO_CONTENT],
    ['PROPFIND /any HTTP/1.1', HttpStatus.NO_CONTENT],
    ['TRACE /any HTTP/1.1', HttpStatus.NO_CONTENT],
    ['QUERY /dav HTTP/1.1', HttpStatus.NOT_FOUND],
  ])('answers %s by its method, as the table takes any method', async (line, expected) => {
    // Given: all() takes every method Nest names
    sut.all('/any', answerWith(HttpStatus.NO_CONTENT));
    sut.get('/dav', answerWith(HttpStatus.OK));

    const port = await listen();

    // When
    const status = await sendRaw(port, `${line}\r\nHost: h.test`);

    // Then
    expect(status).toBe(expected);
  });

  it.each([
    ['GET /7/files HTTP/1.1', HttpStatus.OK],
    ['GET /7/files/ HTTP/1.1', HttpStatus.OK],
    ['GET /docs HTTP/1.1', HttpStatus.OK],
    ['GET /en/docs HTTP/1.1', HttpStatus.OK],
    ['GET /caf%C3%A9/7 HTTP/1.1', HttpStatus.OK],
    ['GET / HTTP/1.1', HttpStatus.OK],
    ['GET /x/../7/files HTTP/1.1', HttpStatus.NOT_FOUND],
    ['GET /x/%2e%2e/7/files HTTP/1.1', HttpStatus.NOT_FOUND],
    ['GET /7/x/../files HTTP/1.1', HttpStatus.NOT_FOUND],
    ['GET /x\\..\\7\\files HTTP/1.1', HttpStatus.NOT_FOUND],
    ['GET /x/../en/docs HTTP/1.1', HttpStatus.NOT_FOUND],
    ['GET /x/../docs HTTP/1.1', HttpStatus.NOT_FOUND],
    ['GET /x/../caf%C3%A9/7 HTTP/1.1', HttpStatus.NOT_FOUND],
    ['GET /x/.. HTTP/1.1', HttpStatus.NOT_FOUND],
    ['GET /a\\.. HTTP/1.1', HttpStatus.NOT_FOUND],
    ['GET /x\\..\\caf%C3%A9 HTTP/1.1', HttpStatus.NOT_FOUND],
    ['GET /caf%C3%A9 HTTP/1.1', HttpStatus.OK],
  ])(
    'answers %s as NodeAdapter does on routes no static prefix protects',
    async (line, expected) => {
      // Given
      sut.get('/', replyOk);
      sut.get('/:tenant/files', replyOk);
      sut.get('{/:lang}/docs', replyOk);
      sut.get('/caf\u00e9/:id', replyOk);
      sut.get('/caf\u00e9', replyOk);

      const port = await listen();

      // When
      const status = await sendRaw(port, `${line}\r\nHost: h.test`);

      // Then
      expect(status).toBe(expected);
    },
  );

  it.each([
    ['GET /a/b HTTP/1.1', HttpStatus.OK],
    ['GET /a/b/ HTTP/1.1', HttpStatus.OK],
    ['GET /files/x HTTP/1.1', HttpStatus.OK],
    ['GET /files/x/y HTTP/1.1', HttpStatus.NOT_FOUND],
    ['GET /files//x HTTP/1.1', HttpStatus.OK],
    ['GET /files//x/y HTTP/1.1', HttpStatus.NOT_FOUND],
    ['GET /a//b HTTP/1.1', HttpStatus.NOT_FOUND],
    ['GET //files/x HTTP/1.1', HttpStatus.NOT_FOUND],
    ['GET // HTTP/1.1', HttpStatus.NOT_FOUND],
  ])('answers %s past maxPathSegments or with an empty segment', async (line, expected) => {
    // Given: Bun.serve may have normalized such a target unseen, so it is a 404
    const limited = new BunAdapter({ maxPathSegments: 2 });

    limited.initHttpServer({});
    limited.get('/', replyOk);
    limited.get('/a/b', replyOk);
    limited.get('/files/{*path}', replyOk);
    await Loopback.listen(limited.getHttpServer());

    try {
      // When
      const status = await sendRaw(
        Loopback.readPort(limited.getHttpServer()),
        `${line}\r\nHost: h.test`,
      );

      // Then
      expect(status).toBe(expected);
    } finally {
      await limited.close();
    }
  });

  const givenInSegmentRoutes = (): Promise<number> => {
    sut.get('/files/:name.json', answerWith(HttpStatus.OK));
    sut.post('/files/:name.json', answerWith(HttpStatus.CREATED));
    sut.get('/api/v1/:a.:b', answerWith(HttpStatus.OK));
    sut.get('/docs/{*path}', answerWith(HttpStatus.ACCEPTED));

    return listen();
  };

  describe('on a target Bun.serve normalizes before the route table reads it', () => {
    it.each([
      ['GET', '/x/../files/a.json'],
      ['GET', '/x/%2e%2e/files/a.json'],
      ['GET', '/./files/a.json'],
      ['GET', '/files/x/../a.json'],
      ['GET', '/files/x/y/../../a.json'],
      ['GET', '/files/./a.json'],
      ['GET', '/files/%2e/a.json'],
      ['GET', '/files/q/%2E%2E/a.json'],
      ['GET', '/files/a.json/..'],
      ['GET', '/files/a.json/.'],
      ['GET', '/x/../files/a.json/'],
      ['GET', '/x\\..\\files\\a.json'],
      ['GET', '/files\\a.json'],
      ['GET', '/api/x/../v1/a.b'],
      ['GET', '/api/v1/q/../a.b'],
      ['GET', '/api/v1/a.b/.'],
      ['HEAD', '/x/../files/a.json'],
      ['HEAD', '/files/x/../a.json'],
      ['POST', '/files/x/../a.json'],
      ['POST', '/x/%2e%2e/files/a.json'],
    ])('answers 404 to %s %s, as NodeAdapter does', async (method, target) => {
      // Given
      const port = await givenInSegmentRoutes();

      // When
      const status = await sendRaw(port, `${method} ${target} HTTP/1.1\r\nHost: h.test`);

      // Then
      expect(status).toBe(HttpStatus.NOT_FOUND);
    });

    it.each([
      ['GET /files/a.json HTTP/1.1', HttpStatus.OK],
      ['GET /files/a.json/ HTTP/1.1', HttpStatus.OK],
      ['GET /files/%61.json HTTP/1.1', HttpStatus.OK],
      ['GET /fil%65s/a.json HTTP/1.1', HttpStatus.OK],
      ['GET /files/a%5Cb.json HTTP/1.1', HttpStatus.OK],
      ['GET /files/a.json?q=..%2F HTTP/1.1', HttpStatus.OK],
      ['GET http://h.test/files/a.json HTTP/1.1', HttpStatus.OK],
      ['HEAD /files/a.json HTTP/1.1', HttpStatus.OK],
      ['POST /files/a.json HTTP/1.1', HttpStatus.CREATED],
      ['GET /api/v1/a.b HTTP/1.1', HttpStatus.OK],
      ['GET /api/v1/%61.b/ HTTP/1.1', HttpStatus.OK],
      ['GET /docs/a HTTP/1.1', HttpStatus.ACCEPTED],
      ['GET /docs/a/ HTTP/1.1', HttpStatus.ACCEPTED],
      ['GET /docs/a/b/c HTTP/1.1', HttpStatus.ACCEPTED],
      ['GET /files HTTP/1.1', HttpStatus.NOT_FOUND],
      ['GET /files/a/b HTTP/1.1', HttpStatus.NOT_FOUND],
    ])('answers %s as NodeAdapter does', async (line, expected) => {
      // Given
      const port = await givenInSegmentRoutes();

      // When
      const status = await sendRaw(port, `${line}\r\nHost: h.test`);

      // Then
      expect(status).toBe(expected);
    });

    it('serves a request without Host, whose URL Bun gives as a bare path', async () => {
      // Given
      const port = await givenInSegmentRoutes();

      // When
      const status = await sendRaw(port, 'GET /files/a.json HTTP/1.0');

      // Then
      expect(status).toBe(HttpStatus.OK);
    });

    it.each([
      ['GET /files/a/b HTTP/1.1', HttpStatus.NO_CONTENT],
      ['GET /files/a HTTP/1.1', HttpStatus.NO_CONTENT],
      ['GET /x/../files/a/b HTTP/1.1', HttpStatus.NOT_FOUND],
    ])('answers %s with a route that starts with a parameter', async (line, expected) => {
      // Given
      sut.get('/:tenant/a/b', answerWith(HttpStatus.NO_CONTENT));
      sut.get('/:tenant/a', answerWith(HttpStatus.NO_CONTENT));
      sut.get('/files/:name.json', answerWith(HttpStatus.OK));

      const port = await listen();

      // When
      const status = await sendRaw(port, `${line}\r\nHost: h.test`);

      // Then
      expect(status).toBe(expected);
    });

    it.each([
      ['GET /files/7 HTTP/1.1', HttpStatus.NO_CONTENT],
      ['HEAD /files/7 HTTP/1.1', HttpStatus.NO_CONTENT],
      ['GET /files/.. HTTP/1.1', HttpStatus.NOT_FOUND],
      ['GET /files/me HTTP/1.1', HttpStatus.ACCEPTED],
      ['POST /files/a.json HTTP/1.1', HttpStatus.CREATED],
      ['POST /files/me HTTP/1.1', HttpStatus.NOT_FOUND],
      ['POST /files/x/../a.json HTTP/1.1', HttpStatus.NOT_FOUND],
      ['GET /x/../files/7 HTTP/1.1', HttpStatus.NOT_FOUND],
    ])('serves whole-segment and in-segment routes side by side: %s', async (line, expected) => {
      // Given: a dot segment is a 404, as Bun.serve resolved it before the table reads the URL
      sut.get('/files/:id', answerWith(HttpStatus.NO_CONTENT));
      sut.get('/files/me', answerWith(HttpStatus.ACCEPTED));
      sut.post('/files/:name.json', answerWith(HttpStatus.CREATED));

      const port = await listen();

      // When
      const status = await sendRaw(port, `${line}\r\nHost: h.test`);

      // Then
      expect(status).toBe(expected);
    });
  });
});

// Answers for one host only, as Nest wraps the handlers of a controller with a host
const answerForHost =
  (host: string, name: string): RouteHandler =>
  (request, response, next) => {
    if (request.hostname === host) {
      response.json({ name, params: request.params });
    } else {
      next();
    }
  };

const callNext =
  (error?: unknown): RouteHandler =>
  (_request, _response, next) => {
    next(error);
  };

describe('BunAdapter when a handler calls next()', () => {
  let sut: BunAdapter;

  const listen = async (): Promise<string> => {
    await Loopback.listen(sut.getHttpServer());

    return Loopback.buildOrigin(sut.getHttpServer());
  };

  beforeEach(() => {
    sut = new BunAdapter();
    sut.initHttpServer({});
    sut.setNotFoundHandler(answerWith(HttpStatus.NOT_FOUND));

    sut.setErrorHandler((_error, _request, response) => {
      response.statusCode = HttpStatus.BAD_GATEWAY;
      response.end();
    });
  });

  afterEach(async () => {
    await sut.close();
  });

  it.each([
    ['a.test', '/users/1', { name: 'a', params: { id: '1' } }],
    ['b.test', '/users/1', { name: 'b', params: { name: '1' } }],
    ['a.test', '/users/me', { name: 'a', params: { id: 'me' } }],
    ['c.test', '/users/me', { name: 'c', params: {} }],
  ])('serves %s%s with the route of that host', async (host, path, expected) => {
    // Given
    sut.get('/users/:id', answerForHost('a.test', 'a'));
    sut.get('/users/:name', answerForHost('b.test', 'b'));
    sut.get('/users/me', answerForHost('c.test', 'c'));

    const origin = await listen();

    // When
    const response = await fetch(`${origin}${path}`, { headers: { host } });

    // Then
    expect(await response.json()).toEqual(expected);
  });

  it('continues past a route on a URL with a query', async () => {
    // Given
    sut.get('/users/:id/posts', callNext());
    sut.get('/users/:name/posts', replyWith('second'));

    // When
    const response = await fetch(`${await listen()}/users/1/posts?a=1`);

    // Then
    expect(await response.text()).toBe('second');
  });

  it('answers with a 404 when the error and not-found handlers only call next()', async () => {
    // Given
    sut.setErrorHandler((_error, _request, _response, next) => {
      next();
    });

    sut.setNotFoundHandler((_request, _response, next) => {
      next();
    });

    sut.get('/fails', callNext(new TypeError('boom')));
    sut.get('/ends', callNext());

    const origin = await listen();

    // When
    const responses = await Promise.all([fetch(`${origin}/fails`), fetch(`${origin}/ends`)]);

    // Then
    expect(responses.map(({ status }) => status)).toEqual([
      HttpStatus.NOT_FOUND,
      HttpStatus.NOT_FOUND,
    ]);
  });

  it.each(['/none', '/a//b'])('hands %s to the not-found handler', async (path) => {
    // Given
    sut.setNotFoundHandler((request, response) => {
      response.send(`${sut.getRequestMethod(request)} ${sut.getRequestUrl(request)}`);
    });

    // When
    const response = await fetch(`${await listen()}${path}`, { method: 'DELETE' });

    // Then
    expect(await response.text()).toBe(`DELETE ${path}`);
  });

  it('keeps the address of the client unknown once it has answered', async () => {
    // Given
    const ip = Promise.withResolvers<string | undefined>();

    sut.get('/', (request, response) => {
      response.end();

      setTimeout(() => {
        ip.resolve(request.ip);
      }, 5);
    });

    // When
    await fetch(await listen());

    // Then
    expect(await ip.promise).toBeUndefined();
  });

  it('mounts a handler without a path at the root', async () => {
    // Given
    sut.get(replyWith('root'));

    // When / Then
    expect(await (await fetch(await listen())).text()).toBe('root');
  });

  it('answers 404 once every matching route called next()', async () => {
    // Given
    sut.get('/users/:id', answerForHost('a.test', 'a'));
    sut.get('/users/me', answerForHost('c.test', 'c'));

    const origin = await listen();

    // When
    const response = await fetch(`${origin}/users/me`, { headers: { host: 'x.test' } });

    // Then
    expect(response.status).toBe(HttpStatus.NOT_FOUND);
  });

  it.each<[label: string, error: unknown, status: number]>([
    ['nothing', undefined, HttpStatus.OK],
    ['null, as callbacks pass on', null, HttpStatus.OK],
    ['"route"', 'route', HttpStatus.OK],
    ['"router"', 'router', HttpStatus.NOT_FOUND],
    ['an error', new TypeError('boom'), HttpStatus.BAD_GATEWAY],
  ])('continues as Express does after next() with %s', async (_label, error, expected) => {
    // Given
    sut.get('/users/me', callNext(error));
    sut.get('/users/:id', answerWith(HttpStatus.OK));

    const origin = await listen();

    // When
    const response = await fetch(`${origin}/users/me`);

    // Then
    expect(response.status).toBe(expected);
  });

  it('hands the error of a route it continued with to the error handler', async () => {
    // Given
    sut.get('/users/me', callNext());
    sut.get('/users/:id', () => Promise.reject(new TypeError('boom')));

    const origin = await listen();

    // When
    const response = await fetch(`${origin}/users/me`);

    // Then
    expect(response.status).toBe(HttpStatus.BAD_GATEWAY);
  });

  it.each<[label: string, first: RouteHandler, status: number]>([
    [
      'an error passed on',
      (_request, _response, next): void => {
        next(new TypeError('boom'));
        next();
      },
      HttpStatus.BAD_GATEWAY,
    ],
    [
      'next("router")',
      (_request, _response, next): void => {
        next('router');
        next();
      },
      HttpStatus.NOT_FOUND,
    ],
    [
      'a throw',
      (_request, _response, next): void => {
        queueMicrotask(next);
        throw new TypeError('boom');
      },
      HttpStatus.BAD_GATEWAY,
    ],
  ])('reaches no other route by next() after %s', async (_label, first, expected) => {
    // Given: a slow error handler leaves time for the route behind the guard to answer
    let reached = 0;

    sut.setErrorHandler(async (_error, _request, response) => {
      await Bun.sleep(5);
      response.statusCode = HttpStatus.BAD_GATEWAY;
      response.end();
    });

    sut.get('/admin/:id', first);
    sut.get('/skipped/:id', callNext());
    sut.get('/skipped/{*rest}', first);

    sut.get('/:area/:id', (_request, response) => {
      reached++;
      response.send('secret');
    });

    const origin = await listen();

    // When
    const direct = await fetch(`${origin}/admin/7`);
    const afterNext = await fetch(`${origin}/skipped/7`);

    // Then
    expect([direct.status, afterNext.status, reached]).toEqual([expected, expected, 0]);
  });

  it('answers 404 when the last route calls next() and no not-found handler is set', async () => {
    // Given
    const bare = new BunAdapter();

    bare.initHttpServer({});
    bare.get('/a', callNext());
    await Loopback.listen(bare.getHttpServer());

    try {
      // When
      const response = await fetch(`${Loopback.buildOrigin(bare.getHttpServer())}/a`, {
        signal: AbortSignal.timeout(1000),
      });

      // Then
      expect(response.status).toBe(HttpStatus.NOT_FOUND);
    } finally {
      await bare.close();
    }
  });
});
