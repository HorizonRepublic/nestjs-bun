import type { ExceptionFilter } from '@nestjs/common';
import { Controller, Get, HttpException, Module, Param, Render, Res } from '@nestjs/common';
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

const failures: Readonly<Record<string, (response: BunHttpResponse) => unknown>> = {
  header: (response) =>
    response.setHeader('content-disposition', 'attachment; filename="\u0416.pdf"'),
  cookie: (response) => response.cookie('n', 'v', { domain: 'a;b' }),
  twice: (response) => response.send('first').send('second'),
  file: (response) => {
    response.sendFile('/none/file.txt');
  },
};

@Controller()
class FailingController {
  @Get('view')
  @Render('none')
  public show(): object {
    return {};
  }

  @Get(':name')
  public fail(@Param('name') name: string, @Res() response: BunHttpResponse): void {
    failures[name]?.(response);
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
