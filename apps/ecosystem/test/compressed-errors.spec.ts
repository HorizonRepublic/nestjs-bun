import { gzipSync } from 'node:zlib';

import { Catch, Controller, Get, HttpCode, Module, UseFilters } from '@nestjs/common';
import type { ArgumentsHost, ExceptionFilter, INestApplication } from '@nestjs/common';

import compression from 'compression';

import { BunAdapter } from '@nestjs-bun/platform';
import type { BunHttpResponse } from '@nestjs-bun/platform';

import { TestApp } from './testing/test-app.ts';

interface WrappedResponse {
  end(this: void, ...values: readonly unknown[]): unknown;
  writeHead(this: void, ...values: readonly unknown[]): unknown;
}

type Middleware = (request: unknown, response: WrappedResponse, next: () => void) => void;

const text = 'some text '.repeat(500);

@Catch()
class LargeFilter implements ExceptionFilter {
  public catch(_error: unknown, host: ArgumentsHost): void {
    host.switchToHttp().getResponse<BunHttpResponse>().status(500).json({ text });
  }
}

@Catch()
class ZippingFilter implements ExceptionFilter {
  public catch(_error: unknown, host: ArgumentsHost): void {
    host
      .switchToHttp()
      .getResponse<BunHttpResponse>()
      .status(500)
      .setHeader('content-encoding', 'gzip')
      .send(gzipSync(JSON.stringify({ text })));
  }
}

@Controller()
class TextController {
  @Get('text')
  public text(): string {
    return text;
  }

  @Get('zipped')
  @UseFilters(ZippingFilter)
  public zipped(): string {
    return text;
  }

  @Get('filtered')
  @UseFilters(LargeFilter)
  public filtered(): string {
    return text;
  }

  @Get('invalid')
  @HttpCode(999)
  public invalid(): string {
    return text;
  }
}

@Module({ controllers: [TextController] })
class TextModule {}

// As session libraries do it
const endOnce: Middleware = (_request, response, next) => {
  const { end } = response;
  let isEnded = false;

  response.end = (...values): unknown => {
    if (isEnded) return false;

    isEnded = true;

    return Reflect.apply(end, response, values);
  };

  next();
};

const failAtHead: Middleware = (_request, response, next) => {
  const { writeHead } = response;
  let isDone = false;

  response.writeHead = (...values): unknown => {
    if (isDone) return Reflect.apply(writeHead, response, values);

    isDone = true;

    throw new TypeError('a listener of the headers failed');
  };

  next();
};

describe('An error of an answer that compression has begun', () => {
  let app: INestApplication;

  const ask = async (
    adapter: Parameters<typeof TestApp.start>[1],
    path: string,
    middleware: readonly unknown[],
  ): Promise<unknown[]> => {
    app = await TestApp.start(TextModule, adapter, (created) => {
      created.use(...middleware);
    });

    const response = await fetch(`${await app.getUrl()}/${path}`, {
      headers: { 'accept-encoding': 'gzip' },
    });

    return [response.status, await response.json()];
  };

  afterEach(async () => {
    await app.close();
  });

  const failure = [500, { statusCode: 500, message: 'Internal server error' }];

  it.each<[string, readonly unknown[]]>([
    ['alone', [compression()]],
    ['before an end() that works once', [compression(), endOnce]],
    ['after an end() that works once', [endOnce, compression()]],
  ])('can be read for a status that Bun does not send, %s', async (_order, middleware) => {
    // When / Then
    expect(await ask(new BunAdapter(), 'invalid', middleware)).toEqual(failure);
  });

  it('can be read when a filter sends more, and the listener that fails comes last', async () => {
    // Given
    const middleware = [compression(), failAtHead, endOnce];

    // When
    const answer = await ask(new BunAdapter(), 'filtered', middleware);

    // Then
    expect(answer).toEqual([500, { text }]);
  });

  it('keeps the encoding of a filter that compresses by itself', async () => {
    // When
    const answer = await ask(new BunAdapter(), 'zipped', [failAtHead, endOnce]);

    // Then
    expect(answer).toEqual([500, { text }]);
  });

  it('can be read for any size, when the listener that fails comes last', async () => {
    // Given
    const middleware = [compression({ threshold: 0 }), endOnce, failAtHead];

    // When / Then
    expect(await ask(new BunAdapter(), 'text', middleware)).toEqual(failure);
  });

  it('can be read when a listener of the headers fails, whose body NodeAdapter cuts', async () => {
    // When
    const answer = await ask(new BunAdapter(), 'text', [failAtHead, compression(), endOnce]);

    // Then
    expect(answer).toEqual(failure);
  });
});
