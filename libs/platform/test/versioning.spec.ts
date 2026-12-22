import {
  Controller,
  Get,
  HttpStatus,
  Module,
  VERSION_NEUTRAL,
  Version,
  VersioningType,
} from '@nestjs/common';
import type { VersioningOptions } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '../src/index.ts';
import type { BunHttpRequest, BunHttpResponse, NestBunApplication } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';
import type { NextFunction } from '../src/types/route.ts';

@Controller('cats')
class CatsController {
  @Version('1')
  @Get()
  public first(): string {
    return 'one';
  }

  @Version(['2', '3'])
  @Get()
  public second(): string {
    return 'two or three';
  }

  @Version(['4', VERSION_NEUTRAL])
  @Get('any')
  public fourthOrNone(): string {
    return 'four or none';
  }

  @Version(VERSION_NEUTRAL)
  @Get('neutral')
  public neutral(): string {
    return 'neutral';
  }

  @Version('1')
  @Get(':id')
  public one(): string {
    return 'by id';
  }
}

@Controller('dogs')
class DogsController {
  @Get()
  public list(): string {
    return 'dogs';
  }
}

@Controller({ path: 'birds', version: '5' })
class BirdsController {
  @Get()
  public list(): string {
    return 'birds';
  }
}

@Module({ controllers: [CatsController, DogsController, BirdsController] })
class CatsModule {}

const header: VersioningOptions = { type: VersioningType.HEADER, header: 'X-Version' };
const mediaType: VersioningOptions = { type: VersioningType.MEDIA_TYPE, key: 'v=' };

// Reads "?want=1,2" as a list, "?want=" as an empty one and "?only=1" as one version
const custom: VersioningOptions = {
  type: VersioningType.CUSTOM,
  extractor: (request) => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- as applications have to
    const { query } = request as BunHttpRequest;
    const wanted = query['want'];

    if (typeof wanted === 'string') return wanted === '' ? [] : wanted.split(',');

    return String(query['only']);
  },
};

describe('Versioning on BunAdapter', () => {
  let app: NestBunApplication;

  const start = async (versioning: VersioningOptions): Promise<void> => {
    app = await NestFactory.create<NestBunApplication>(CatsModule, new BunAdapter(), {
      logger: false,
    });

    app.enableVersioning(versioning);
  };

  const ask = async (path: string, headers: Record<string, string> = {}): Promise<string> => {
    if (!app.getHttpServer().listening) await app.listen(0, Loopback.host);

    const response = await fetch(`${await app.getUrl()}${path}`, { headers });

    return response.ok ? response.text() : String(response.status);
  };

  afterEach(async () => {
    await app.close();
  });

  const notFound = String(HttpStatus.NOT_FOUND);

  it.each<[string, string, Record<string, string>]>([
    ['/cats', 'one', { 'x-version': '1' }],
    ['/cats', 'two or three', { 'X-VERSION': '3' }],
    ['/cats', notFound, { 'x-version': '4' }],
    ['/cats', notFound, {}],
    ['/cats/any', 'four or none', {}],
    ['/cats/any', 'four or none', { 'x-version': '4' }],
    ['/cats/any', 'by id', { 'x-version': '1' }],
    ['/cats/any', notFound, { 'x-version': '2' }],
    ['/cats/neutral', 'neutral', { 'x-version': '9' }],
    ['/cats/neutral', 'neutral', {}],
  ])('by header answers %s with "%s" for %j', async (path, expected, headers) => {
    // Given
    await start(header);

    // Then
    expect(await ask(path, headers)).toBe(expected);
  });

  it.each([
    ['application/json;v=1', 'one'],
    ['text/html, application/json; q=1; v=2', 'two or three'],
    ['application/json;v="1"', 'one'],
    ['application/json;v="\\1"', 'one'],
    ['a/b;x="c;v=1", application/json;v=2', 'two or three'],
    ['application/json;v=1;v=2', 'one'],
    ['application/json;x="v=1', notFound],
    ['text/html;q=1, v=1', notFound],
    ['v=1', notFound],
    ['application/json', notFound],
  ])('by media type answers "%s" with "%s"', async (accept, expected) => {
    // Given
    await start(mediaType);

    // Then
    expect(await ask('/cats', { accept })).toBe(expected);
  });

  it.each([
    ['/cats?only=1', 'one'],
    ['/cats?only=9', notFound],
    ['/cats?want=9,3', 'two or three'],
    ['/cats?want=8,9', notFound],
    ['/cats?want=', notFound],
    ['/cats/any?want=', 'four or none'],
  ])('by an extractor answers %s with "%s"', async (path, expected) => {
    // Given
    await start(custom);

    // Then
    expect(await ask(path)).toBe(expected);
  });

  it('takes the version of @Controller() or defaultVersion for a route without its own', async () => {
    // Given
    await start({ ...header, defaultVersion: '7' });

    // Then
    expect(await ask('/birds', { 'x-version': '5' })).toBe('birds');
    expect(await ask('/birds', { 'x-version': '7' })).toBe(notFound);
    expect(await ask('/dogs', { 'x-version': '7' })).toBe('dogs');
    expect(await ask('/dogs')).toBe(notFound);
  });

  it('leaves a route without any version to every request', async () => {
    // Given
    await start(header);

    // Then
    expect(await ask('/dogs', { 'x-version': '7' })).toBe('dogs');
  });

  it('goes by the headers that middleware left', async () => {
    // Given
    await start(header);

    app.use((request: BunHttpRequest, _response: BunHttpResponse, next: NextFunction) => {
      request.headers['x-version'] ??= '1';
      next();
    });

    // Then
    expect(await ask('/cats')).toBe('one');
    expect(await ask('/cats', { 'x-version': '2' })).toBe('two or three');
  });

  it.each([[1], [['1']], [null]])(
    'takes %p that middleware left for no version of any route',
    async (left) => {
      // Given
      await start(header);

      app.use((request: BunHttpRequest, _response: BunHttpResponse, next: NextFunction) => {
        Object.assign(request.headers, { 'x-version': left });
        next();
      });

      // Then: not even of those for requests without a version
      expect(await ask('/cats/any')).toBe(notFound);
    },
  );

  it.each([null, 5, Promise.resolve('1')])(
    'serves no version for %p of an extractor',
    async (given) => {
      // Given
      await start({ type: VersioningType.CUSTOM, extractor: () => Object(given ?? {}) });

      // Then
      expect(await ask('/cats/any')).toBe(notFound);
    },
  );

  it.each(['', 'X Version', 'x:'])('refuses the header name "%s" at startup', async (name) => {
    // Given
    await start({ type: VersioningType.HEADER, header: name });

    // Then
    await expect(app.init()).rejects.toMatchObject({ name: 'UnsupportedFeatureError' });
  });

  it('answers 500 when the extractor fails', async () => {
    // Given
    await start({
      type: VersioningType.CUSTOM,
      extractor: () => {
        throw new TypeError('no version');
      },
    });

    // Then
    expect(await ask('/cats')).toBe(String(HttpStatus.INTERNAL_SERVER_ERROR));
  });
});
