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
} from '@nestjs/common';

import request from 'supertest';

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
  @HttpCode(204)
  public empty(): void {}

  @Get('header')
  @Header('x-greeting', 'hello')
  public header(): string {
    return 'with header';
  }

  @Get('redirect')
  @Redirect('https://nestjs.com', 301)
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
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('text/plain; charset=utf-8');
    expect(response.text).toBe('Hello World!');
  });

  it('replies to an object with JSON', async () => {
    // When
    const response = await request(app.getHttpServer()).get('/json');

    // Then
    expect(response.status).toBe(200);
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
    expect(response.status).toBe(201);
    expect(response.body).toEqual(payload);
  });

  it('sends the status set by @HttpCode() with an empty body', async () => {
    // When
    const response = await request(app.getHttpServer()).get('/empty');

    // Then
    expect(response.status).toBe(204);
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
    expect(response.status).toBe(301);
    expect(response.headers['location']).toBe('https://nestjs.com');
  });

  it('reports the client address', async () => {
    // When
    const response = await request(app.getHttpServer()).get('/ip');

    // Then
    expect(response.body.ip).toMatch(/127\.0\.0\.1$/);
  });

  it("answers an unknown route with Nest's 404 body", async () => {
    // When
    const response = await request(app.getHttpServer()).get('/missing');

    // Then
    expect(response.status).toBe(404);

    expect(response.body).toEqual({
      statusCode: 404,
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
    expect(response.status).toBe(400);
    expect(response.body.error).toBe('Bad Request');
  });
});

describe('BunAdapter listening on a port', () => {
  it('serves requests after app.listen()', async () => {
    // Given
    const app = await TestingApp.create(HelloController);

    await app.listen(0, '127.0.0.1');

    // When
    const response = await fetch(`${await app.getUrl()}/json`);

    // Then
    expect(await response.json()).toEqual({ message: 'Hello World!' });

    await app.close();
  });
});
