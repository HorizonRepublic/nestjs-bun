import type { INestApplication } from '@nestjs/common';
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Ip,
  Param,
  Post,
  Query,
  Redirect,
  HttpStatus,
} from '@nestjs/common';

import request from 'supertest';

import { JsonBodyParser } from '../src/body-parser/json-body-parser.ts';
import { Loopback } from '../src/testing/loopback.ts';
import { TestingApp } from '../src/testing/testing-app.ts';

@Controller()
class HelloController {
  @Get()
  public hello(): string {
    return 'Hello World!';
  }

  @Get('json')
  public json(): { message: string } {
    return { message: 'Hello World!' };
  }

  @Get('users/:id')
  public user(
    @Param('id') id: string,
    @Query('q') q: string | undefined,
  ): { id: string; q?: string } {
    return q === undefined ? { id } : { id, q };
  }

  @Post('echo')
  public echo(@Body() body: unknown): unknown {
    return body;
  }

  @Get('empty')
  @HttpCode(HttpStatus.NO_CONTENT)
  public empty(): void {}

  @Get('header')
  @Header('x-greeting', 'hello')
  public header(): string {
    return 'with header';
  }

  @Get('redirect')
  @Redirect('https://nestjs.com', HttpStatus.MOVED_PERMANENTLY)
  public redirect(): void {}

  @Get('ip')
  public ip(@Ip() ip: string | undefined): { ip: string | undefined } {
    return { ip };
  }
}

describe('Hello world on BunAdapter', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await TestingApp.create(HelloController);
  });

  afterAll(async () => {
    await app.close();
  });

  it('replies to a string with plain text', async () => {
    // When
    const response = await request(app.getHttpServer()).get('/');

    // Then
    expect(response.status).toBe(HttpStatus.OK);
    expect(response.headers['content-type']).toBe('text/plain; charset=utf-8');
    expect(response.text).toBe('Hello World!');
  });

  it('replies to an object with JSON', async () => {
    // When
    const response = await request(app.getHttpServer()).get('/json');

    // Then
    expect(response.status).toBe(HttpStatus.OK);
    expect(response.headers['content-type']).toStartWith('application/json');
    expect(response.body).toEqual({ message: 'Hello World!' });
  });

  it('passes route parameters and the query string to the handler', async () => {
    // When
    const response = await request(app.getHttpServer()).get('/users/42?q=abc');

    // Then
    expect(response.body).toEqual({ id: '42', q: 'abc' });
  });

  it('parses a JSON request body', async () => {
    // Given
    const payload = { name: 'nest', tags: ['bun'] };

    // When
    const response = await request(app.getHttpServer()).post('/echo').send(payload);

    // Then
    expect(response.status).toBe(HttpStatus.CREATED);
    expect(response.body).toEqual(payload);
  });

  it('sends the status set by @HttpCode() with an empty body', async () => {
    // When
    const response = await request(app.getHttpServer()).get('/empty');

    // Then
    expect(response.status).toBe(HttpStatus.NO_CONTENT);
    expect(response.text).toBe('');
  });

  it('sends headers set by @Header()', async () => {
    // When
    const response = await request(app.getHttpServer()).get('/header');

    // Then
    expect(response.headers['x-greeting']).toBe('hello');
  });

  it('redirects as @Redirect() says', async () => {
    // When
    const response = await request(app.getHttpServer()).get('/redirect');

    // Then
    expect(response.status).toBe(HttpStatus.MOVED_PERMANENTLY);
    expect(response.headers['location']).toBe('https://nestjs.com');
  });

  it('reports the client address', async () => {
    // When
    const response = await request(app.getHttpServer()).get('/ip');

    // Then
    expect(response.body.ip).toEndWith(Loopback.host);
  });

  it("answers an unknown route with Nest's 404 body", async () => {
    // When
    const response = await request(app.getHttpServer()).get('/missing');

    // Then
    expect(response.status).toBe(HttpStatus.NOT_FOUND);

    expect(response.body).toEqual({
      statusCode: HttpStatus.NOT_FOUND,
      message: 'Cannot GET /missing',
      error: 'Not Found',
    });
  });

  it('answers a malformed JSON body with 400', async () => {
    // When
    const response = await request(app.getHttpServer())
      .post('/echo')
      .set('content-type', 'application/json')
      .send('{"broken":');

    // Then
    expect(response.status).toBe(HttpStatus.BAD_REQUEST);
    expect(response.body.error).toBe('Bad Request');
  });

  it('answers a body over the limit with 413', async () => {
    // When
    const response = await request(app.getHttpServer())
      .post('/echo')
      .send({ text: 'x'.repeat(JsonBodyParser.limit) });

    // Then
    expect(response.status).toBe(HttpStatus.PAYLOAD_TOO_LARGE);

    expect(response.body).toEqual({
      statusCode: HttpStatus.PAYLOAD_TOO_LARGE,
      message: 'request entity too large',
    });
  });
});

describe('BunAdapter listening on a port', () => {
  it('serves requests after app.listen()', async () => {
    // Given
    const app = await TestingApp.create(HelloController);

    await app.listen(0, Loopback.host);

    // When
    const response = await fetch(`${await app.getUrl()}/json`);

    // Then
    expect(await response.json()).toEqual({ message: 'Hello World!' });

    await app.close();
  });
});
