import { AsyncLocalStorage } from 'node:async_hooks';

import { Body, Controller, Get, HttpStatus, Module, Param, Post } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import request from 'supertest';

import { BunAdapter } from '../src/adapters/bun.adapter.ts';
import type { BunHttpRequest, BunHttpResponse, NestBunApplication } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';
import type { NextFunction } from '../src/types/route.ts';

const storage = new AsyncLocalStorage<string>();
const handled = jest.fn();

@Controller()
class EchoController {
  @Get('users/:id')
  public async find(@Param('id') id: string): Promise<unknown> {
    handled();
    await Bun.sleep(1);

    return { id, stored: storage.getStore() };
  }

  @Post('echo')
  public echo(@Body() body: unknown): unknown {
    handled();

    return { body, stored: storage.getStore() };
  }
}

@Module({ controllers: [EchoController] })
class EchoModule {}

describe('app.use() on BunAdapter', () => {
  let app: NestBunApplication;

  beforeEach(async () => {
    handled.mockReset();

    app = await NestFactory.create<NestBunApplication>(EchoModule, new BunAdapter(), {
      logger: false,
    });
  });

  afterEach(async () => {
    await app.close();
  });

  it('runs middleware in order, before the route', async () => {
    // Given
    const calls: string[] = [];

    app.use((_request: BunHttpRequest, _response: BunHttpResponse, next: NextFunction) => {
      calls.push('first');
      next();
    });

    app.use(async (_request: BunHttpRequest, _response: BunHttpResponse, next: NextFunction) => {
      await Bun.sleep(1);
      calls.push('second');
      next();
    });

    handled.mockImplementation(() => calls.push('route'));
    await app.init();

    // When
    await request(app.getHttpServer()).get('/users/7');

    // Then
    expect(calls).toEqual(['first', 'second', 'route']);
  });

  it('reads the body where the first parser was added', async () => {
    // Given
    const bodies: unknown[] = [];

    const saveBody = (incoming: BunHttpRequest, _response: unknown, next: NextFunction): void => {
      bodies.push(incoming.body);
      next();
    };

    app.use(saveBody);
    app.useBodyParser('json');
    app.use(saveBody);
    await app.init();

    // When
    const response = await request(app.getHttpServer()).post('/echo').send({ name: 'John' });

    // Then
    expect(bodies).toEqual([undefined, { name: 'John' }]);
    expect(response.body).toEqual({ body: { name: 'John' } });
  });

  it('gives middleware for every path no parameters, as it has none', async () => {
    // Given
    const params: unknown[] = [];

    app.use((incoming: BunHttpRequest, _response: unknown, next: NextFunction) => {
      params.push(incoming.params);
      next();
    });

    await app.init();

    // When
    const response = await request(app.getHttpServer()).get('/users/7');

    // Then
    expect(params).toEqual([{}]);
    expect(response.body).toEqual({ id: '7' });
  });

  it('answers without the route when middleware does not call next()', async () => {
    // Given
    app.use((_request: BunHttpRequest, response: BunHttpResponse) => {
      response.statusCode = HttpStatus.UNAUTHORIZED;
      response.end();
    });

    await app.init();

    // When
    const response = await request(app.getHttpServer()).get('/users/7');

    // Then
    expect(response.status).toBe(HttpStatus.UNAUTHORIZED);
    expect(handled).not.toHaveBeenCalled();
  });

  it('runs for a path no route matches, but not for one that cannot be decoded', async () => {
    // Given
    const seen: string[] = [];

    app.use((incoming: BunHttpRequest, _response: unknown, next: NextFunction) => {
      seen.push(incoming.url);
      next();
    });

    await app.init();

    // When
    const missing = await request(app.getHttpServer()).get('/missing');
    const malformed = await request(app.getHttpServer()).get('/%FF');

    // Then
    expect(missing.status).toBe(HttpStatus.NOT_FOUND);
    expect(malformed.status).toBe(HttpStatus.BAD_REQUEST);
    expect(seen).toEqual(['/missing']);
  });

  it.each([
    ['a rejection without a reason', (): Promise<void> => Promise.reject()],
    [
      'an error after next(), while the next middleware still waits',
      (_request: unknown, _response: unknown, next: NextFunction): void => {
        next();

        throw new TypeError('late');
      },
    ],
    [
      'an error, then next()',
      (_request: unknown, _response: unknown, next: NextFunction): void => {
        next(new TypeError('refused'));
        next();
      },
    ],
  ])('never lets a request reach the route after %s', async (_case, middleware) => {
    // Given
    app.use(middleware);

    app.use(async (_request: unknown, _response: unknown, next: NextFunction) => {
      await Bun.sleep(5);
      next();
    });

    await app.init();

    // When
    const response = await request(app.getHttpServer()).get('/users/7');

    // Outlasts the second middleware, which goes on after the answer
    await Bun.sleep(20);

    // Then
    expect(response.status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(handled).not.toHaveBeenCalled();
  });

  it('runs the rest once, however often next() is called', async () => {
    // Given
    app.use((_request: unknown, _response: unknown, next: NextFunction) => {
      next();
      next();
    });

    await app.init();

    // When
    await request(app.getHttpServer()).get('/users/7');

    // Then
    expect(handled).toHaveBeenCalledTimes(1);
  });

  it('runs no other middleware after an error', async () => {
    // Given
    const second = jest.fn();

    app.use((_request: unknown, _response: unknown, next: NextFunction) => {
      next(new TypeError('refused'));
      next();
    });

    app.use(() => {
      second();
    });

    await app.init();

    // When
    await request(app.getHttpServer()).get('/users/7');

    // Then
    expect(second).not.toHaveBeenCalled();
  });

  it('gives each of many concurrent requests its own data', async () => {
    // Given
    app.use((incoming: BunHttpRequest, _response: unknown, next: NextFunction) => {
      storage.run(incoming.url, next);
    });

    await app.listen(0, Loopback.host);

    const origin = await app.getUrl();
    const ids = Array.from({ length: 50 }, (_, index) => String(index));

    // When
    const found = await Promise.all(
      ids.map(async (id) => (await fetch(`${origin}/users/${id}`)).json()),
    );

    const posted = await Promise.all(
      ids.map(async (id) => {
        const response = await fetch(`${origin}/echo?${id}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id }),
        });

        return response.json();
      }),
    );

    // Then
    expect(found).toEqual(ids.map((id) => ({ id, stored: `/users/${id}` })));
    expect(posted).toEqual(ids.map((id) => ({ body: { id }, stored: `/echo?${id}` })));
  });
});
