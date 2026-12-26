import { Controller, Get, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { InvalidAdapterOptionError } from '../src/errors/invalid-adapter-option.error.ts';
import type { BunHttpRequest, BunHttpResponse, NestBunApplication } from '../src/index.ts';
import { BunAdapter } from '../src/index.ts';

@Controller()
class CatsController {
  @Get('cats')
  public list(): string {
    return 'cats';
  }

  @Get('slow')
  public async wait(): Promise<string> {
    await Bun.sleep(50);

    return 'slow';
  }
}

@Module({ controllers: [CatsController] })
class CatsModule {}

describe('Events of the HTTP server', () => {
  let app: NestBunApplication;

  beforeEach(async () => {
    app = await NestFactory.create<NestBunApplication>(CatsModule, new BunAdapter(), {
      logger: false,
    });
  });

  afterEach(async () => {
    await app.close();
  });

  it('tells listeners of "request" about every request and its end', async () => {
    // Given
    const seen: string[] = [];

    app.getHttpServer().on('request', (request: BunHttpRequest, response: BunHttpResponse) => {
      seen.push(request.url);

      response.once('finish', () => {
        seen.push(`finished ${response.statusCode}`);
      });
    });

    await app.listen(0, '127.0.0.1');

    const origin = await app.getUrl();

    // When
    const answers = [await fetch(`${origin}/cats`), await fetch(`${origin}/none`)];

    // Then
    expect(await answers[0]?.text()).toBe('cats');
    expect(seen).toEqual(['/cats', 'finished 200', '/none', 'finished 404']);
  });

  it.each([['no middleware'], ['middleware for another path']])(
    'goes by the URL that a listener has set, with %s',
    async (kind) => {
      // Given
      if (kind !== 'no middleware') app.use('/admin', jest.fn());

      app.getHttpServer().on('request', (request: BunHttpRequest) => {
        request.url = '/cats';
      });

      await app.listen(0, '127.0.0.1');

      // When
      const sut = await fetch(`${await app.getUrl()}/slow`);

      // Then
      expect(await sut.text()).toBe('cats');
    },
  );

  it('takes a listener that comes after listen()', async () => {
    // Given
    const onRequest = jest.fn();

    await app.listen(0, '127.0.0.1');
    app.getHttpServer().on('request', onRequest);

    // When
    await fetch(`${await app.getUrl()}/cats`);

    // Then
    expect(onRequest).toHaveBeenCalledTimes(1);
  });

  it('answers what runs when a tool closes the server before the application does', async () => {
    // Given
    const { promise: started, resolve: start } = Promise.withResolvers<unknown>();

    app.getHttpServer().on('request', start);
    await app.listen(0, '127.0.0.1');

    const answer = fetch(`${await app.getUrl()}/slow`);

    await started;

    // When
    app.getHttpServer().close();
    await app.close();

    // Then
    expect(await (await answer).text()).toBe('slow');
  });

  it.each(['connection', 'secureConnection'])(
    'takes a listener of "%s", which only counts connections',
    (event) => {
      expect(() => app.getHttpServer().on(event, () => undefined)).not.toThrow();
    },
  );

  it.each([[undefined, 'node'] as const, ['bun', 'bun'] as const, ['express', 'express'] as const])(
    'with platformType: %p tells integrations "%s"',
    (platformType, expected) => {
      // Given
      const sut = new BunAdapter(platformType === undefined ? {} : { platformType });

      // When / Then
      expect(sut.getType()).toBe(expected);
    },
  );

  it('shows the server of the application on the socket of a request', async () => {
    // Given
    const seen: unknown[] = [];

    app.use(({ socket }: BunHttpRequest, _response: unknown, next: () => void) => {
      seen.push(socket.server);
      next();
    });

    await app.listen(0, '127.0.0.1');

    // When
    await fetch(await app.getUrl());

    // Then
    expect(seen).toEqual([app.getHttpServer()]);
  });

  it('refuses another platformType', () => {
    // @ts-expect-error -- Fastify has another API
    expect(() => new BunAdapter({ platformType: 'fastify' })).toThrow(InvalidAdapterOptionError);
  });
});
