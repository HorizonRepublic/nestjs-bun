import {
  BadRequestException,
  RequestMethod,
  StreamableFile,
  VERSION_NEUTRAL,
  VersioningType,
  HttpStatus,
} from '@nestjs/common';

import { InvalidAdapterOptionError } from '../../errors/invalid-adapter-option.error.ts';
import { InvalidJsonBodyError } from '../../errors/invalid-json-body.error.ts';
import { UnsupportedFeatureError } from '../../errors/unsupported-feature.error.ts';
import { Loopback } from '../../testing/loopback.ts';
import type { BunAdapterOptions } from '../../types/options.ts';
import type { BunHttpRequest } from '../bun-http-request.ts';
import { BunHttpResponse } from '../bun-http-response.ts';
import { BunAdapter } from '../bun.adapter.ts';

const noop = (): void => {};

describe('BunAdapter', () => {
  let sut: BunAdapter;

  beforeEach(() => {
    sut = new BunAdapter();
  });

  it('identifies its platform as "bun"', () => {
    expect(sut.getType()).toBe('bun');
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
      response.sendEmpty();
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
    const error = new InvalidJsonBodyError(new SyntaxError('Unexpected end of JSON input'));

    // When
    const mapped = sut.mapException(error);

    // Then
    expect(mapped).toBeInstanceOf(BadRequestException);
    expect(mapped).toHaveProperty('cause', error);
  });

  it('leaves other errors to the exception filters unchanged', () => {
    // Given
    const error = new SyntaxError('thrown by a handler');

    // When / Then
    expect(sut.mapException(error)).toBe(error);
  });

  it('ends a response with a message as plain text', async () => {
    // Given
    const response = new BunHttpResponse();

    // When
    sut.end(response, 'bye');

    // Then
    const result = await response.takeResult();

    expect(await result.text()).toBe('bye');
  });

  it('reads, sets and appends response headers', () => {
    // Given
    const response = new BunHttpResponse();

    // When
    sut.setHeader(response, 'x-one', '1');
    sut.appendHeader(response, 'x-one', '2');

    // Then
    expect(sut.getHeader(response, 'x-one')).toBe('1, 2');
  });

  it('answers 500 without a body when a handler fails before Nest installs its error handler', async () => {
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

    expect(bodies).toEqual(['', '']);

    await sut.close();
  });

  it('fails fast on several handlers for one route, which host and version filters need', () => {
    // Given
    sut.get('/whoami', noop);

    // When / Then
    expect(() => {
      sut.get('/whoami', noop);
    }).toThrow(new UnsupportedFeatureError('Several handlers for "GET /whoami"'));
  });

  it('stores no variant of a path whose registration fails', () => {
    // Given
    sut.get('/items', noop);

    // When
    const registerBoth = (): void => {
      sut.get('/items{/:id}', noop);
    };

    // Then
    expect(registerBoth).toThrow(new UnsupportedFeatureError('Several handlers for "GET /items"'));

    expect(() => {
      sut.get('/items/:id', noop);
    }).not.toThrow();
  });

  it('fails fast on rawBody, which it does not keep yet', () => {
    expect(() => {
      sut.registerParserMiddleware(undefined, true);
    }).toThrow(new UnsupportedFeatureError('rawBody'));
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

  it.each([
    '/files/*path',
    '/files/{*path}',
    '/:file{.:ext}',
    '/report.:lang',
    '/a{/b}{/c}{/d}{/e}{/f}{/g}{/h}',
  ])('rejects the path %s, which Bun.serve cannot route natively yet', (path) => {
    expect(() => {
      sut.get(path, noop);
    }).toThrow(new UnsupportedFeatureError(`Route path "${path}"`));
  });

  it.each([
    [
      'app.use()',
      (adapter: BunAdapter): void => {
        adapter.use();
      },
    ],
    [
      'middleware',
      (adapter: BunAdapter): void => {
        adapter.createMiddlewareFactory(RequestMethod.GET);
      },
    ],
    [
      'security hooks',
      (adapter: BunAdapter): void => {
        adapter.registerSecurityHook(() => undefined);
      },
    ],
    [
      'CORS',
      (adapter: BunAdapter): void => {
        adapter.enableCors();
      },
    ],
    [
      'static assets',
      (adapter: BunAdapter): void => {
        adapter.useStaticAssets();
      },
    ],
    [
      'view engines',
      (adapter: BunAdapter): void => {
        adapter.setViewEngine();
      },
    ],
    [
      'rendering',
      (adapter: BunAdapter): void => {
        adapter.render();
      },
    ],
    [
      'version filters',
      (adapter: BunAdapter): void => {
        adapter.applyVersionFilter(noop, VERSION_NEUTRAL, {
          type: VersioningType.HEADER,
          header: 'x-version',
        });
      },
    ],
    [
      'httpsOptions',
      (adapter: BunAdapter): void => {
        adapter.initHttpServer({ httpsOptions: {} });
      },
    ],
    [
      'StreamableFile replies',
      (adapter: BunAdapter): void => {
        adapter.reply(new BunHttpResponse(), new StreamableFile(new Uint8Array()));
      },
    ],
  ])('fails fast on %s, which it does not support yet', (_feature, act) => {
    expect(() => {
      act(sut);
    }).toThrow(UnsupportedFeatureError);
  });
});
