import type { CorsOptions, CorsOptionsDelegate } from '@nestjs/common';
import { Controller, Get, HttpStatus, Logger, Module, Res } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import request from 'supertest';
import type { Response } from 'supertest';

import { BunAdapter } from '../src/adapters/bun.adapter.ts';
import type { BunHttpRequest, BunHttpResponse, NestBunApplication } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';
import { RawHttp } from '../src/testing/raw-http.ts';

type Options = CorsOptions | CorsOptionsDelegate<BunHttpRequest>;

const site = 'https://site.test';
const other = 'https://other.test';

const failAsync = async (): Promise<never> => {
  await Promise.resolve();

  throw new RangeError('no');
};

@Controller()
class ItemsController {
  @Get('items')
  public list(): string[] {
    return [];
  }

  @Get('varied')
  public vary(@Res({ passthrough: true }) response: BunHttpResponse): string {
    response.set('vary', 'Accept-Encoding, origin');

    return 'x';
  }
}

@Module({ controllers: [ItemsController] })
class ItemsModule {}

describe('CORS on BunAdapter', () => {
  let app: NestBunApplication;

  afterEach(async () => {
    jest.restoreAllMocks();
    await app.close();
  });

  // Also options the types refuse, as an unset variable gives them
  const start = async (cors: Options | { origin: unknown } | true): Promise<void> => {
    app = await NestFactory.create<NestBunApplication>(ItemsModule, new BunAdapter(), {
      abortOnError: false,
      logger: false,
    });

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see above
    app.enableCors(cors === true ? undefined : (cors as Options));
    await app.init();
  };

  const ask = (origin: string, path = '/items'): Promise<Response> =>
    request(app.getHttpServer()).get(path).set('origin', origin);

  const preflight = (headers: Record<string, string> = {}): Promise<Response> =>
    request(app.getHttpServer())
      .options('/items')
      .set({ origin: site, 'access-control-request-method': 'PUT', ...headers });

  describe('the origin', () => {
    it('is any one by default, also through the option of create()', async () => {
      // Given
      app = await NestFactory.create<NestBunApplication>(ItemsModule, new BunAdapter(), {
        cors: true,
        logger: false,
      });

      await app.init();

      // When
      const { headers } = await ask(site);

      // Then
      expect(headers).toHaveProperty('access-control-allow-origin', '*');
      expect(headers).not.toHaveProperty('vary');
    });

    it.each<[string, CorsOptions['origin'], string | undefined, string | undefined]>([
      ['true', true, site, other],
      ['a string', site, site, site],
      ['a pattern', /site\.test$/, site, undefined],
      ['a list', ['https://a.test', /site\.test$/], site, undefined],
      ['an empty list', [], undefined, undefined],
      [
        'a function',
        (origin, callback): void => {
          callback(null, origin === site);
        },
        site,
        undefined,
      ],
    ])('follows %s', async (_kind, origin, forSite, forOther) => {
      // Given
      await start({ origin });

      // When
      const [allowed, refused] = [await ask(site), await ask(other)];

      // Then
      expect(allowed.headers['access-control-allow-origin']).toBe(forSite);
      expect(refused.headers['access-control-allow-origin']).toBe(forOther);
    });

    it('matches a pattern with the "g" flag every time', async () => {
      // Given
      await start({ origin: /site/g });

      // When
      const answers = [await ask(site), await ask(site)];

      // Then
      expect(answers.map(({ headers }) => headers['access-control-allow-origin'])).toEqual([
        site,
        site,
      ]);
    });

    it('keeps caches apart, also on an error', async () => {
      // Given
      await start({ origin: true });

      // When
      const missing = await ask(site, '/none');
      const varied = await ask(site, '/varied');

      // Then
      expect(missing.status).toBe(HttpStatus.NOT_FOUND);
      expect(missing.headers).toHaveProperty('vary', 'Origin');
      expect(varied.headers).toHaveProperty('vary', 'Accept-Encoding, origin');
    });

    it.each([
      ['false', false],
      ['undefined, as an unset variable leaves it', undefined],
    ])('turns CORS off with %s', async (_kind, origin) => {
      // Given
      await start({ origin });

      // When
      const answer = await preflight();

      // Then
      expect(answer.status).toBe(HttpStatus.NOT_FOUND);
      expect(answer.headers).not.toHaveProperty('access-control-allow-origin');
    });
  });

  describe('a preflight', () => {
    it('is answered with what the options allow', async () => {
      // Given
      await start({
        origin: site,
        methods: ['GET', 'PUT'],
        allowedHeaders: ['x-a', 'x-b'],
        exposedHeaders: 'x-c',
        credentials: true,
        maxAge: 0,
        optionsSuccessStatus: HttpStatus.OK,
      });

      // When
      const { status, headers } = await preflight({ 'access-control-request-headers': 'x-z' });

      // Then
      expect(status).toBe(HttpStatus.OK);

      expect(headers).toMatchObject({
        'access-control-allow-origin': site,
        'access-control-allow-methods': 'GET,PUT',
        'access-control-allow-headers': 'x-a,x-b',
        'access-control-expose-headers': 'x-c',
        'access-control-allow-credentials': 'true',
        'access-control-max-age': '0',
      });
    });

    it('allows the headers the browser asks for by default', async () => {
      // Given
      await start(true);

      // When
      const asked = await preflight({ 'access-control-request-headers': 'x-one, x-two' });
      const plain = await preflight();

      // Then
      expect(asked.status).toBe(HttpStatus.NO_CONTENT);
      expect(asked.headers).toHaveProperty('access-control-allow-headers', 'x-one, x-two');
      expect(asked.headers).toHaveProperty('vary', 'Access-Control-Request-Headers');
      expect(plain.headers).not.toHaveProperty('access-control-allow-headers');
    });

    it('goes on to the routes with preflightContinue', async () => {
      // Given
      await start({ preflightContinue: true });

      // When
      const { status, headers } = await preflight();

      // Then
      expect(status).toBe(HttpStatus.NOT_FOUND);
      expect(headers).toHaveProperty('access-control-allow-origin', '*');
    });
  });

  it('adds to the Vary header of earlier middleware once', async () => {
    // Given
    app = await NestFactory.create<NestBunApplication>(ItemsModule, new BunAdapter(), {
      logger: false,
    });

    app.use((_request: unknown, response: BunHttpResponse, next: () => void) => {
      response.set('vary', 'Accept-Encoding, origin');
      next();
    });

    app.enableCors({ origin: true });
    await app.init();

    // When
    const { headers } = await ask(site);

    // Then
    expect(headers).toHaveProperty('vary', 'Accept-Encoding, origin');
  });

  it('names no origin to a request without one, and no methods outside of a preflight', async () => {
    // Given
    await start({ origin: true });

    // When
    const { headers } = await request(app.getHttpServer()).get('/items');

    // Then
    expect(headers).not.toHaveProperty('access-control-allow-origin');
    expect(headers).not.toHaveProperty('access-control-allow-methods');
  });

  it('allows credentials only when they are true', async () => {
    // Given
    await start({ origin: site });

    // When
    const { headers } = await ask(site);

    // Then
    expect(headers).not.toHaveProperty('access-control-allow-credentials');
  });

  describe('options only JavaScript lets through', () => {
    it.each([
      ['a String object', { origin: Object(site) }, site],
      ['a list of String objects', { origin: [Object(site)] }, undefined],
      ['null', { origin: null }, undefined],
    ])('allows no other origin for %s', async (_kind, options, expected) => {
      // Given
      await start(options);

      // When
      const { headers } = await ask(other);

      // Then
      expect(headers['access-control-allow-origin']).toBe(expected);
    });

    it('refuses an option it does not have, which could allow every origin', async () => {
      // Given
      await start(true);

      const mistyped: object = { origins: [site] };

      // Then
      expect(() => {
        app.enableCors(mistyped);
      }).toThrow('enableCors() has no option "origins"');
    });

    it('allows no origin when a function chooses an option it does not have', async () => {
      // Given
      const mistyped: object = { origins: [site] };

      await start((_incoming, callback) => {
        callback(null, mistyped);
      });

      // When
      const { status, headers } = await ask(other);

      // Then
      expect(status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
      expect(headers).not.toHaveProperty('access-control-allow-origin');
    });

    it.each([true, false])('allows no origin when a function answers %j', async (answer) => {
      // Given
      await start((_incoming, callback) => {
        Reflect.apply(callback, undefined, [null, answer]);
      });

      // When
      const { status, headers } = await ask(other);

      // Then
      expect(status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
      expect(headers).not.toHaveProperty('access-control-allow-origin');
    });

    it('keeps to the older name of allowedHeaders', async () => {
      // Given
      const older: object = { headers: ['x-a', 'x-b'] };

      await start(older);

      // When
      const { headers } = await preflight({ 'access-control-request-headers': 'x-z' });

      // Then
      expect(headers).toHaveProperty('access-control-allow-headers', 'x-a,x-b');
    });

    it.each([[[]], [['']], [new Set(['x-a'])]])(
      'allows no header with nothing usable under that name: %p',
      async (headers) => {
        // Given
        const older: object = { headers };

        await start(older);

        // When
        const answer = await preflight({ 'access-control-request-headers': 'x-z' });

        // Then
        expect(answer.headers).not.toHaveProperty('access-control-allow-headers');
      },
    );

    it('takes maxAge as text, as a configuration gives it', async () => {
      // Given
      const configured: object = { maxAge: '600' };

      await start(configured);

      // When
      const { headers } = await preflight();

      // Then
      expect(headers).toHaveProperty('access-control-max-age', '600');
    });

    it('takes false for an option that is not set', async () => {
      // Given
      const unset: object = { allowedHeaders: false, exposedHeaders: false, maxAge: false };

      await start(unset);

      // When
      const { headers } = await preflight({ 'access-control-request-headers': 'x-z' });

      // Then
      expect(headers).toHaveProperty('access-control-allow-headers', 'x-z');
      expect(headers).not.toHaveProperty('access-control-expose-headers');
      expect(headers).not.toHaveProperty('access-control-max-age');
    });
  });

  it('follows a list of origins the application replaces', async () => {
    // Given
    const options: CorsOptions = { origin: [site] };

    await start(options);
    options.origin = [other];

    // When
    const [former, present] = [await ask(site), await ask(other)];

    // Then
    expect(former.headers).not.toHaveProperty('access-control-allow-origin');
    expect(present.headers).toHaveProperty('access-control-allow-origin', other);
  });

  describe('a function of the application', () => {
    it('keeps the process when it allows an origin no header can carry', async () => {
      // Given: Bun lets the DEL character through, and the callback runs outside of our calls
      await start({
        origin: (_origin, callback): void => {
          setTimeout(() => {
            callback(null, true);
          }, 1);
        },
      });

      await app.listen(0, Loopback.host);

      const port = Number(new URL(await app.getUrl()).port);

      // When
      const sut = await RawHttp.send(port, 'GET /items HTTP/1.1\r\nHost: x\r\nOrigin: a\x7fb');

      // Then
      expect(RawHttp.readStatus(sut)).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
      expect((await ask(site)).status).toBe(HttpStatus.OK);
    });

    it('may choose the options for each request', async () => {
      // Given
      await start((incoming, callback) => {
        callback(null, { origin: incoming.url === '/items' ? site : false });
      });

      // When
      const [items, varied] = [await ask(site), await ask(site, '/varied')];

      // Then
      expect(items.headers).toHaveProperty('access-control-allow-origin', site);
      expect(varied.headers).not.toHaveProperty('access-control-allow-origin');
    });

    it.each<[string, Options]>([
      [
        'an origin function that passes an error on',
        {
          origin: (_origin, callback): void => {
            callback(new RangeError('no'));
          },
        },
      ],
      [
        'a delegate that passes an error on',
        (_incoming, callback): void => {
          callback(new RangeError('no'), {});
        },
      ],
      // oxlint-disable-next-line typescript/no-misused-promises -- as JavaScript allows
      ['an async function that fails', { origin: failAsync }],
      // oxlint-disable-next-line typescript/no-misused-promises -- as JavaScript allows
      ['one that rejects with a text', (): Promise<never> => Promise.reject('no')],
    ])('answers 500 for %s', async (_kind, options) => {
      // Given
      await start(options);

      // When
      const { status } = await ask(site);

      // Then
      expect(status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    });

    it('may leave the options out', async () => {
      // Given
      await start((_incoming, callback) => {
        // @ts-expect-error -- as JavaScript allows
        callback(null, null);
      });

      // When
      const { headers } = await ask(site);

      // Then
      expect(headers).toHaveProperty('access-control-allow-origin', '*');
    });

    it('is taken by its first answer; a later error is logged', async () => {
      // Given
      const errors = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

      await start({
        origin: (_origin, callback): void => {
          callback(null, site);
          callback(null, other);
          callback(new RangeError('late'));
        },
      });

      // When
      const { headers } = await ask(site);

      // Then
      expect(headers).toHaveProperty('access-control-allow-origin', site);
      expect(errors).toHaveBeenCalledTimes(1);
    });
  });
});
