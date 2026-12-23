import type { INestApplication } from '@nestjs/common';
import { Controller, Get, Module, RequestMethod } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NodeAdapter } from '@nestjs/platform-node';

import type { BunHttpRequest, BunHttpResponse } from '../src/index.ts';
import { BunAdapter } from '../src/index.ts';
import type { NextFunction } from '../src/types/route.ts';

@Controller()
class PagesController {
  @Get('page')
  public show(): string {
    return 'page';
  }

  @Get('health')
  public check(): string {
    return 'healthy';
  }
}

@Module({ controllers: [PagesController] })
class PagesModule {}

type Setup = (app: INestApplication) => void;

const shownHeaders = ['content-type', 'content-security-policy', 'x-content-type-options'];

const ask = async (
  adapter: BunAdapter | NodeAdapter,
  setup: Setup,
  path: string,
  method = 'GET',
): Promise<object> => {
  const app = await NestFactory.create(PagesModule, adapter, { logger: false });

  setup(app);
  await app.listen(0, '127.0.0.1');

  const response = await fetch(`${await app.getUrl()}${path}`, { method });

  const answer = {
    status: response.status,
    text: await response.text(),
    headers: shownHeaders.map((name) => response.headers.get(name)),
  };

  await app.close();

  return answer;
};

const show = (_request: BunHttpRequest, response: BunHttpResponse): void => {
  response.json(response.req.params);
};

const prefixed: Setup = (app) => {
  app.setGlobalPrefix('api', { exclude: [{ path: 'health', method: RequestMethod.GET }] });
};

const tenanted: Setup = (app) => {
  app.setGlobalPrefix('v/:tenant');
};

const rewriting: Setup = (app) => {
  app.setGlobalPrefix('api');

  app.use((request: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
    request.url = '/other';
    response.setHeader('Content-Type', 'text/html');
    next();
  });
};

describe('A path without a route, as on NodeAdapter', () => {
  it.each([
    ['/api/page', 'GET'],
    ['/api/none', 'GET'],
    ['/api', 'GET'],
    ['/apix', 'GET'],
    ['/API/page', 'GET'],
    ['/elsewhere?a=1', 'GET'],
    ['/elsewhere', 'HEAD'],
    ['/%3Cscript%3E', 'GET'],
    ['/', 'POST'],
    ['/health', 'GET'],
    ['/health', 'POST'],
    ['/health/x', 'GET'],
  ])('answers %s to %s with a global prefix', async (path, method) => {
    // When
    const actual = await ask(new BunAdapter(), prefixed, path, method);

    // Then
    expect(actual).toEqual(await ask(new NodeAdapter(), prefixed, path, method));
  });

  it.each(['/v/1/none', '/v', '/w/1'])(
    'answers %s with a parameter in the prefix',
    async (path) => {
      // When
      const actual = await ask(new BunAdapter(), tenanted, path);

      // Then
      expect(actual).toEqual(await ask(new NodeAdapter(), tenanted, path));
    },
  );

  it.each(['', '/'])('leaves every path to the filters with the prefix %j', async (prefix) => {
    // Given
    const setup: Setup = (app) => {
      app.setGlobalPrefix(prefix);
    };

    // When
    const answer = await ask(new BunAdapter(), setup, '/none');

    // Then
    expect(answer).toHaveProperty('text', expect.stringContaining('"statusCode":404'));
  });

  it('goes by the URL that middleware left, and shows the one that was sent', async () => {
    // When
    const actual = await ask(new BunAdapter(), rewriting, '/api/none');

    // Then
    expect(actual).toEqual(await ask(new NodeAdapter(), rewriting, '/api/none'));
  });
});

describe('A wildcard route without a slash, as on NodeAdapter', () => {
  it.each(
    ['{*any}', '*any', '/{*any}'].flatMap((route) =>
      ['/', '/a', '/a/b', '/a/b/', '/a%20b/c'].map((path) => [route, path]),
    ),
  )('gives %s of %s', async (route, path) => {
    // Given
    const setup: Setup = (app) => {
      app.getHttpAdapter().get(route, show);
    };

    // When
    const actual = await ask(new BunAdapter(), setup, path);

    // Then
    expect(actual).toEqual(await ask(new NodeAdapter(), setup, path));
  });
});
