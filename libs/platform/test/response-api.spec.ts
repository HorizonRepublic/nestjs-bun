import type { ArgumentsHost, ExceptionFilter, INestApplication } from '@nestjs/common';
import {
  Catch,
  ConflictException,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Res,
  UseFilters,
} from '@nestjs/common';

import request from 'supertest';

import type { BunHttpRequest, BunHttpResponse } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';
import { TestingApp } from '../src/testing/testing-app.ts';

// The filter from Nest's documentation
@Catch(HttpException)
class HttpExceptionFilter implements ExceptionFilter<HttpException> {
  public catch(exception: HttpException, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const response = http.getResponse<BunHttpResponse>();
    const { url } = http.getRequest<BunHttpRequest>();
    const status = exception.getStatus();

    response.status(status).json({ statusCode: status, path: url });
  }
}

@Controller()
@UseFilters(HttpExceptionFilter)
class ResponseApiController {
  @Get('fails')
  public fail(): never {
    throw new ConflictException();
  }

  @Get('passes')
  public pass(@Res({ passthrough: true }) response: BunHttpResponse): object {
    response.status(HttpStatus.ACCEPTED).set('x-one', '1');

    return { ok: true };
  }

  @Get('sends')
  public send(@Res({ passthrough: true }) response: BunHttpResponse): void {
    response.json({ ok: true });
  }

  @Get('writes-head')
  public writeHead(@Res() response: BunHttpResponse): void {
    response.writeHead(HttpStatus.ACCEPTED).end('text');
  }

  @Get('sends-twice')
  public sendTwice(@Res() response: BunHttpResponse): void {
    response.send('first');
    response.send('second');
  }
}

describe('Response API in a Nest application', () => {
  let sut: INestApplication;

  beforeAll(async () => {
    sut = await TestingApp.create(ResponseApiController);
    await sut.listen(0, Loopback.host);
  });

  afterAll(async () => {
    await sut.close();
  });

  it('answers through an exception filter written for Express', async () => {
    const response = await request(sut.getHttpServer()).get('/fails?a=1');

    expect(response.status).toBe(HttpStatus.CONFLICT);
    expect(response.body).toEqual({ statusCode: HttpStatus.CONFLICT, path: '/fails?a=1' });
  });

  it('keeps the status and headers a passthrough handler sets', async () => {
    const response = await request(sut.getHttpServer()).get('/passes');

    expect(response.status).toBe(HttpStatus.ACCEPTED);
    expect(response.headers['x-one']).toBe('1');
    expect(response.body).toEqual({ ok: true });
  });

  it('keeps a head that was written before the text', async () => {
    const response = await request(sut.getHttpServer()).get('/writes-head');

    expect(response.status).toBe(HttpStatus.ACCEPTED);
    expect(response.text).toBe('text');

    // The type of Bun, as the head has none of ours
    expect(response.headers['content-type']).toBe('text/plain;charset=utf-8');
  });

  it.each([
    ['/sends', '{"ok":true}'],
    ['/sends-twice', 'first'],
  ])('gives the client of %s the first reply', async (path, text) => {
    const response = await request(sut.getHttpServer()).get(path);

    expect(response.status).toBe(HttpStatus.OK);
    expect(response.text).toBe(text);
  });
});
