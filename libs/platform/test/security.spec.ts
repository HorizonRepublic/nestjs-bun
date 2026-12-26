import {
  Controller,
  Get,
  HttpStatus,
  Module,
  Post,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { RequestHandler } from '@nestjs/common/internal';
import { NestFactory } from '@nestjs/core';

import request from 'supertest';

import { BunAdapter } from '../src/adapters/bun.adapter.ts';
import type { BunHttpRequest, BunHttpResponse, NestBunApplication } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';
import { RawHttp } from '../src/testing/raw-http.ts';
import type { NextFunction } from '../src/types/route.ts';

const handled = jest.fn();

@Controller()
class OrdersController {
  @Get('orders')
  public list(): string[] {
    return [];
  }

  @Post('orders')
  public create(): string {
    handled();

    return 'created';
  }

  @Post('webhooks/:name')
  public receive(): string {
    return 'received';
  }
}

@Module({ controllers: [OrdersController] })
class OrdersModule {}

const turnIntoPost: RequestHandler<BunHttpRequest> = (incoming, _response, next) => {
  incoming.method = 'POST';
  next?.();
};

describe('Security features of Nest on BunAdapter', () => {
  let adapter: BunAdapter;
  let app: NestBunApplication;

  beforeEach(async () => {
    handled.mockReset();

    adapter = new BunAdapter();

    app = await NestFactory.create<NestBunApplication>(OrdersModule, adapter, {
      logger: false,
    });
  });

  afterEach(async () => {
    await app.close();
  });

  describe('useSecurityHeaders()', () => {
    it.each([
      ['a route', '/orders', HttpStatus.OK],
      ['no route', '/none', HttpStatus.NOT_FOUND],
      ['a malformed path', '/%zz', HttpStatus.BAD_REQUEST],
      ['a path with an empty segment', '//orders', HttpStatus.NOT_FOUND],
    ])('sets the headers on the answer for %s', async (_what, path, status) => {
      // Given
      app.useSecurityHeaders();
      await app.init();

      // When
      const sut = await request(app.getHttpServer()).get(path);

      // Then
      expect(sut.status).toBe(status);
      expect(sut.headers).toHaveProperty('x-content-type-options', 'nosniff');
      expect(sut.headers).toHaveProperty('content-security-policy');
    });
  });

  it.each<[string, () => void]>([
    [
      'middleware',
      (): void => {
        app.use(turnIntoPost);
      },
    ],
    [
      'a route',
      (): void => {
        adapter.get('/orders', turnIntoPost);
      },
    ],
  ])(
    'keeps what middleware did to the headers when %s changes the method',
    async (_who, change) => {
      // Given
      app.useSecurityHeaders();

      app.use((_incoming: unknown, response: BunHttpResponse, next: NextFunction) => {
        response.setHeader('content-security-policy', "script-src 'nonce-a'");
        response.removeHeader('x-frame-options');
        next();
      });

      change();
      await app.init();

      // When
      const sut = await request(app.getHttpServer()).get('/orders');

      // Then
      expect(sut.headers).toHaveProperty('content-security-policy', "script-src 'nonce-a'");
      expect(sut.headers).not.toHaveProperty('x-frame-options');
      expect(sut.headers).toHaveProperty('x-content-type-options', 'nosniff');
    },
  );

  it.each([undefined, null, false, 0, ''])(
    'asks the next security hook after one that returns %p',
    async (passed) => {
      // Given
      // Against its type, as JavaScript may do
      Reflect.apply(adapter.registerSecurityHook.bind(adapter), undefined, [(): unknown => passed]);
      app.enableCsrfProtection();
      await app.init();

      // When
      const forged = await request(app.getHttpServer())
        .post('/orders')
        .set('sec-fetch-site', 'cross-site');

      const own = await request(app.getHttpServer()).get('/orders');

      // Then
      expect([forged.status, own.status]).toEqual([HttpStatus.FORBIDDEN, HttpStatus.OK]);
      expect(handled).not.toHaveBeenCalled();
    },
  );

  it('keeps the headers of a refusal when middleware changes the method', async () => {
    // Given
    app.use(turnIntoPost);

    adapter.registerSecurityHook((incoming: BunHttpRequest, response) => {
      if (incoming.method !== 'POST') return undefined;

      response.setHeader('www-authenticate', 'Key');

      return new UnauthorizedException();
    });

    await app.init();

    // When
    const sut = await request(app.getHttpServer()).get('/orders');

    // Then
    expect(sut.status).toBe(HttpStatus.UNAUTHORIZED);
    expect(sut.headers).toHaveProperty('www-authenticate', 'Key');
  });

  it('keeps a security hook of the application next to those of Nest', async () => {
    // Given
    const passed = jest.fn();

    adapter.registerSecurityHook((incoming: BunHttpRequest) =>
      incoming.headers['x-key'] === undefined ? new UnauthorizedException() : undefined,
    );

    app.useSecurityHeaders();
    app.enableCsrfProtection();

    adapter.registerSecurityHook(() => {
      passed();
    });

    await app.init();

    const server = app.getHttpServer();

    // When
    const refused = await request(server).get('/orders');
    const crossSite = { 'x-key': '1', 'sec-fetch-site': 'cross-site' };
    const forged = await request(server).post('/orders').set(crossSite);
    const sut = await request(server).get('/orders').set('x-key', '1');

    // Then
    expect([refused.status, forged.status, sut.status]).toEqual([
      HttpStatus.UNAUTHORIZED,
      HttpStatus.FORBIDDEN,
      HttpStatus.OK,
    ]);

    expect(passed).toHaveBeenCalledTimes(1);
    expect(sut.headers).toHaveProperty('x-content-type-options', 'nosniff');
  });

  describe('enableCsrfProtection()', () => {
    it('answers a cross-site POST with 403 before anything else runs', async () => {
      // Given
      const onRequest = jest.fn();

      app.use((_incoming: unknown, _response: unknown, next: NextFunction) => {
        onRequest();
        next();
      });

      app.useSecurityHeaders();
      app.enableCsrfProtection();
      await app.init();

      // When
      const sut = await request(app.getHttpServer())
        .post('/orders')
        .set('sec-fetch-site', 'cross-site')
        .set('content-type', 'application/json')
        .send('{broken');

      // Then
      expect(sut.status).toBe(HttpStatus.FORBIDDEN);
      expect(sut.headers).toHaveProperty('x-content-type-options', 'nosniff');
      expect(onRequest).not.toHaveBeenCalled();
      expect(handled).not.toHaveBeenCalled();
    });

    it('leaves the status to a hook that has failed when nobody can let the request in', async () => {
      // Given
      adapter.setOnRequestHook((_incoming, _response, done) => {
        done(new ServiceUnavailableException());
      });

      app.enableCsrfProtection();
      await app.init();

      // When
      const sut = await request(app.getHttpServer())
        .post('/orders')
        .set('sec-fetch-site', 'cross-site');

      // Then
      expect(sut.status).toBe(HttpStatus.SERVICE_UNAVAILABLE);
      expect(handled).not.toHaveBeenCalled();
    });

    it('leaves the error of a hook that has answered to error middleware', async () => {
      // Given
      const seen: string[] = [];

      adapter.setOnRequestHook((_incoming, response, done) => {
        response.end('from the hook');
        done(new TypeError('the hook'));
      });

      app.use(({ message }: Error, _incoming: unknown, _response: unknown, _next: NextFunction) => {
        seen.push(message);
      });

      app.useSecurityHeaders();
      await app.init();

      // When
      const sut = await request(app.getHttpServer()).get('/orders');

      // Then
      expect(sut.text).toBe('from the hook');
      expect(seen).toEqual(['the hook']);
    });

    it('comes before middleware also for a request whose hook has failed', async () => {
      // Given
      const onRequest = jest.fn();

      adapter.setOnRequestHook((_incoming, _response, done) => {
        done(new TypeError('the hook'));
      });

      app.use((_error: Error, _incoming: unknown, _response: unknown, next: NextFunction) => {
        next();
      });

      app.use((_incoming: unknown, response: BunHttpResponse) => {
        onRequest();
        response.send('proxied');
      });

      app.useSecurityHeaders();
      app.enableCsrfProtection();
      await app.init();

      // When
      const sut = await request(app.getHttpServer())
        .post('/orders')
        .set('sec-fetch-site', 'cross-site');

      // Then
      expect(sut.status).toBe(HttpStatus.FORBIDDEN);
      expect(sut.headers).toHaveProperty('x-content-type-options', 'nosniff');
      expect(onRequest).not.toHaveBeenCalled();
    });

    it.each([
      ['a GET request', 'get', '/orders', 'cross-site', HttpStatus.OK],
      ['its own site', 'post', '/orders', 'same-origin', HttpStatus.CREATED],
      ['an excluded route', 'post', '/webhooks/pay', 'cross-site', HttpStatus.CREATED],
    ] as const)('lets %s pass', async (_what, method, path, site, status) => {
      // Given
      app.enableCsrfProtection({ exclude: ['webhooks/:name'] });
      await app.init();

      // When
      const sut = await request(app.getHttpServer())[method](path).set('sec-fetch-site', site);

      // Then
      expect(sut.status).toBe(status);
    });

    it.each([
      ['an escaped one', '/webhooks/%2e%2e/orders'],
      ['one Bun shortens to an excluded path', '/webhooks/pay%3f/../orders'],
    ])('lets no cross-site request in through %s', async (_what, path) => {
      // Given
      const onRequest = jest.fn();

      app.enableCsrfProtection({ exclude: ['webhooks/:name'] });

      app.use((_incoming: unknown, _response: unknown, next: NextFunction) => {
        onRequest();
        next();
      });

      await app.listen(0, Loopback.host);

      // When: fetch() would resolve the dots itself
      const sut = await RawHttp.send(
        Number(new URL(await app.getUrl()).port),
        `POST ${path} HTTP/1.1\r\nHost: x\r\nOrigin: https://evil.test`,
      );

      // Then
      expect(RawHttp.readStatus(sut)).toBeOneOf([HttpStatus.FORBIDDEN, HttpStatus.NOT_FOUND]);
      expect(onRequest).not.toHaveBeenCalled();
      expect(handled).not.toHaveBeenCalled();
    });

    it('checks a request again when middleware changes its method', async () => {
      // Given: as method-override does
      app.use((incoming: BunHttpRequest, _response: unknown, next: NextFunction) => {
        incoming.method = 'POST';
        next();
      });

      app.enableCsrfProtection();
      await app.init();

      // When
      const { status } = await request(app.getHttpServer())
        .get('/orders')
        .set('sec-fetch-site', 'cross-site');

      // Then
      expect(status).toBe(HttpStatus.FORBIDDEN);
      expect(handled).not.toHaveBeenCalled();
    });

    it('checks a request again when a route changes its method and calls next()', async () => {
      // Given
      app.enableCsrfProtection();

      app.getHttpAdapter().get('/orders', turnIntoPost);

      await app.init();

      // When
      const { status } = await request(app.getHttpServer())
        .get('/orders')
        .set('sec-fetch-site', 'cross-site');

      // Then
      expect(status).toBe(HttpStatus.FORBIDDEN);
      expect(handled).not.toHaveBeenCalled();
    });
  });
});
