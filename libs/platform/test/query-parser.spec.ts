import type { ArgumentsHost } from '@nestjs/common';
import { BadRequestException, Controller, Get, Logger, Module, Query } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import * as qs from 'qs';

import type {
  BunHttpRequest,
  BunHttpResponse,
  NestBunApplication,
  NextFunction,
  QueryParser,
} from '../src/index.ts';
import { BunAdapter } from '../src/index.ts';

@Controller()
class QueryController {
  @Get()
  public show(@Query() query: object): object {
    return query;
  }
}

@Module({ controllers: [QueryController] })
class QueryModule {}

const parseStrictly = (query: string): Record<string, unknown> =>
  qs.parse(query, { depth: 1, strictDepth: true });

describe('A querystringParser that throws', () => {
  let errors: ReturnType<typeof jest.spyOn>;
  let app: NestBunApplication;

  const start = async (querystringParser: QueryParser, fastRoutes = true): Promise<void> => {
    const adapter = new BunAdapter({ querystringParser, fastRoutes });

    app = await NestFactory.create<NestBunApplication>(QueryModule, adapter, { logger: false });
  };

  beforeEach(() => {
    errors = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await app.close();
  });

  it.each([
    ['a handler', false, true],
    ['a handler that Nest runs', false, false],
    ['middleware', true, true],
  ])('is a 400 in %s', async (_where, readsEarly, fastRoutes) => {
    // Given
    await start(parseStrictly, fastRoutes);

    if (readsEarly) {
      app.use((request: BunHttpRequest, _response: unknown, next: NextFunction) => {
        Object.keys(request.query);
        next();
      });
    }

    await app.init();

    // When
    const { statusCode, body } = await app.inject('/?a[b][c][d]=1');

    // Then
    expect(statusCode).toBe(400);

    expect(JSON.parse(body)).toEqual({
      statusCode: 400,
      message: 'The query string is not valid',
      error: 'Bad Request',
    });
  });

  it('gives filters its error as the cause', async () => {
    // Given
    const caught: unknown[] = [];

    await start(parseStrictly);

    app.useGlobalFilters({
      catch: (error: unknown, host: ArgumentsHost): void => {
        caught.push(error);
        host.switchToHttp().getResponse<BunHttpResponse>().sendStatus(400);
      },
    });

    await app.init();

    // When
    await app.inject('/?a[b][c][d]=1');

    // Then
    expect(caught).toEqual([expect.any(BadRequestException)]);
    expect(caught[0]).toHaveProperty('cause', expect.any(RangeError));
  });

  it('still answers what the parser takes', async () => {
    // Given
    await start(parseStrictly);
    await app.init();

    // When
    const { statusCode, body } = await app.inject('/?a[b]=1');

    // Then
    expect([statusCode, JSON.parse(body)]).toEqual([200, { a: { b: '1' } }]);
  });

  it('stays a 500 in the log for a mistake in its code', async () => {
    // Given
    const mistake = new TypeError('undefined is not a function');

    await start(() => {
      throw mistake;
    });

    await app.init();

    // When
    const { statusCode, body } = await app.inject('/?a=1');

    // Then
    expect(statusCode).toBe(500);
    expect(body).not.toContain(mistake.message);
    expect(errors).toHaveBeenCalledWith(mistake);
  });
});
