import type { ExceptionFilter } from '@nestjs/common';
import {
  Controller,
  Get,
  HttpException,
  Module,
  Render,
  Res,
  BadGatewayException,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import {
  BunAdapter,
  InvalidCookieError,
  InvalidHeaderValueError,
  ResponseAlreadySentError,
  SendFileError,
  ViewError,
} from '../src/index.ts';
import type { BunHttpResponse, NestBunApplication } from '../src/index.ts';
import { TestingRequest } from '../src/testing/testing-request.ts';

@Controller()
class FailingController {
  @Get('view')
  @Render('none')
  public show(): object {
    return {};
  }

  @Get('header')
  public setHeader(@Res() response: BunHttpResponse): void {
    response.setHeader('content-disposition', 'attachment; filename="\u0416.pdf"');
  }

  @Get('cookie')
  public setCookie(@Res() response: BunHttpResponse): void {
    response.cookie('n', 'v', { domain: 'a;b' });
  }

  @Get('twice')
  public answerTwice(@Res() response: BunHttpResponse): void {
    response.send('first').send('second');
  }

  @Get('file')
  public miss(@Res() response: BunHttpResponse): void {
    response.sendFile('/none/file.txt');
  }

  @Get('callback/file')
  public async sendFile(@Res() response: BunHttpResponse): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<unknown>();

    response.sendFile('/none/file.txt', resolve);
    response.send({ isSendFileError: (await promise) instanceof SendFileError });
  }
}

@Module({ controllers: [FailingController] })
class FailingModule {}

describe('A global exception filter that fails itself', () => {
  it.each([
    ['with an HttpException, which gives the status', new BadGatewayException('secret'), 502],
    ['with another error, which gives a 500', new RangeError('secret'), 500],
    [
      'with a status that does not exist, which gives a 500',
      new HttpException('secret', 1000),
      500,
    ],
    ['with the status of a success, which gives a 500', new HttpException('secret', 204), 500],
    [
      'with an exception that is broken itself, which still gives its status',
      Object.assign(new HttpException('secret', 400), {
        getStatus: () => {
          throw new TypeError('no status');
        },
      }),
      400,
    ],
  ])('%s', async (_what, failure, status) => {
    // Given
    @Controller()
    class FailingController {
      @Get()
      public fail(): never {
        throw new TypeError('first');
      }
    }

    @Module({ controllers: [FailingController] })
    class FailingModule {}

    const app = await NestFactory.create<NestBunApplication>(FailingModule, new BunAdapter(), {
      logger: false,
    });

    app.useGlobalFilters({
      catch: () => {
        throw failure;
      },
    });

    await app.init();

    // When
    const sut = await app.inject('/');

    // Then
    expect(sut.statusCode).toBe(status);
    expect(sut.body).not.toContain('secret');
    await app.close();
  });
});

describe('A filter that answers and then fails', () => {
  it('keeps its answer, and the process', async () => {
    // Given
    const rejected = jest.fn();

    process.on('unhandledRejection', rejected);

    const app = await NestFactory.create<NestBunApplication>(FailingModule, new BunAdapter(), {
      logger: false,
    });

    app.useGlobalFilters({
      catch: (_error, host) => {
        host.switchToHttp().getResponse<BunHttpResponse>().status(418).send('mine');

        throw new BadGatewayException();
      },
    });

    await app.init();

    // When
    const sut = await app.inject('/view');

    await Bun.sleep(5);
    process.off('unhandledRejection', rejected);

    // Then
    expect([sut.statusCode, sut.body]).toEqual([418, 'mine']);
    expect(rejected).not.toHaveBeenCalled();
    await app.close();
  });
});

describe('Errors an application can catch', () => {
  let app: NestBunApplication;
  let caught: unknown[];

  beforeEach(async () => {
    const collect: ExceptionFilter = {
      catch: (error, host) => {
        const response = host.switchToHttp().getResponse<BunHttpResponse>();

        caught.push(error);
        if (!response.headersSent) response.status(500).end();
      },
    };

    caught = [];

    app = await NestFactory.create<NestBunApplication>(FailingModule, new BunAdapter(), {
      logger: false,
    });

    app.useGlobalFilters(collect);

    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('tell a missing value from one that HTTP cannot carry, and a write from headers', async () => {
    // Given
    const { res } = TestingRequest.create();
    const failure = Promise.withResolvers<unknown>();

    // When
    const set = (): unknown =>
      Reflect.apply(res.setHeader.bind(res), undefined, ['x-one', undefined]);

    const writeHead = (): unknown =>
      Reflect.apply(res.writeHead.bind(res), undefined, [200, { 'x-two': undefined }]);

    // Then
    expect(set).toThrow(expect.objectContaining({ code: 'ERR_HTTP_INVALID_HEADER_VALUE' }));
    expect(writeHead).toThrow(expect.objectContaining({ code: 'ERR_HTTP_INVALID_HEADER_VALUE' }));
    expect(writeHead).toThrow('The value of the "x-two" header is missing');
    res.on('error', failure.resolve).end('all');
    res.write('late');
    expect(await failure.promise).toMatchObject({ code: 'ERR_STREAM_WRITE_AFTER_END' });
  });

  it.each([
    ['header', 'ERR_INVALID_CHAR'],
    ['twice', 'ERR_HTTP_HEADERS_SENT'],
  ])('have the code of Node where it has one: %s', async (name, code) => {
    // When
    await app.inject(`/${name}`);

    // Then
    expect(caught).toMatchObject([{ code }]);
  });

  it.each([
    ['header', InvalidHeaderValueError],
    ['cookie', InvalidCookieError],
    ['twice', ResponseAlreadySentError],
    ['view', ViewError],
  ])('reach the filters as the exported class: %s', async (name, expected) => {
    // When
    await app.inject(`/${name}`);

    // Then
    expect(caught).toEqual([expect.any(expected)]);
  });

  it('are an HttpException for a missing file, with the reason as its cause', async () => {
    // When
    await app.inject('/file');

    // Then
    expect(caught).toEqual([expect.any(HttpException)]);
    expect(caught).toMatchObject([{ cause: expect.any(SendFileError) }]);
  });

  it('reach the callback of sendFile() as they are', async () => {
    expect((await app.inject('/callback/file')).body).toBe('{"isSendFileError":true}');
  });
});
