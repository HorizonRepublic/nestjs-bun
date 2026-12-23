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

  it.each(['connection', 'secureConnection'])(
    'takes a listener of "%s", which only counts connections',
    (event) => {
      expect(() => app.getHttpServer().on(event, () => undefined)).not.toThrow();
    },
  );

  it.each([
    [undefined, 'bun'] as const,
    ['node', 'node'] as const,
    ['express', 'express'] as const,
  ])('with platformType: %p tells integrations "%s"', (platformType, expected) => {
    // Given
    const sut = new BunAdapter(platformType === undefined ? {} : { platformType });

    // When / Then
    expect(sut.getType()).toBe(expected);
  });

  it('refuses another platformType', () => {
    // @ts-expect-error -- Fastify has another API
    expect(() => new BunAdapter({ platformType: 'fastify' })).toThrow(InvalidAdapterOptionError);
  });
});
