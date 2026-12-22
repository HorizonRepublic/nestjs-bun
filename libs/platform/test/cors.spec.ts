import type { CorsOptions, CorsOptionsDelegate } from '@nestjs/common';
import { Controller, Get, HttpStatus, Logger, Module, Res } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import request from 'supertest';
import type { Response } from 'supertest';

import { BunAdapter } from '../src/adapters/bun.adapter.ts';
import type { BunHttpRequest, BunHttpResponse, NestBunApplication } from '../src/index.ts';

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
    await app.close();
  });

  // Also options the types refuse, as an unset variable gives them
  const start = async (
    cors: Options | { origin: CorsOptions['origin'] | undefined } | true,
  ): Promise<void> => {
    app = await NestFactory.create<NestBunApplication>(ItemsModule, new BunAdapter(), {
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

  describe('a function of the application', () => {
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
      errors.mockRestore();
    });
  });
});
