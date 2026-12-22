import type { RawBodyRequest } from '@nestjs/common';
import { Body, Controller, HttpStatus, Module, Post, Req } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import request from 'supertest';

import { BunAdapter } from '../src/adapters/bun.adapter.ts';
import type { BunHttpRequest } from '../src/index.ts';
import type { NestBunApplication } from '../src/types/application.ts';

@Controller()
class BodyController {
  @Post('echo')
  public echo(@Body() body: unknown): unknown {
    return body;
  }

  @Post('raw')
  public raw(@Req() incoming: RawBodyRequest<BunHttpRequest>): string {
    return String(incoming.rawBody);
  }
}

@Module({ controllers: [BodyController] })
class BodyModule {}

describe('Body parsers of an application', () => {
  let app: NestBunApplication;

  const create = async (options: { rawBody?: boolean; bodyParser?: boolean }): Promise<void> => {
    app = await NestFactory.create<NestBunApplication>(BodyModule, new BunAdapter(), {
      logger: false,
      ...options,
    });
  };

  afterEach(async () => {
    await app.close();
  });

  it('replaces the default JSON parser, so its limit counts', async () => {
    // Given
    await create({});
    app.useBodyParser('json', { limit: '1mb' });
    await app.init();

    // When
    const response = await request(app.getHttpServer())
      .post('/echo')
      .send({ text: 'x'.repeat(200_000) });

    // Then
    expect(response.status).toBe(HttpStatus.CREATED);
  });

  it('gives the handler the bytes with rawBody', async () => {
    // Given
    await create({ rawBody: true });
    app.useBodyParser('text');
    await app.init();

    const sut = request(app.getHttpServer());

    // When
    const json = await sut.post('/raw').type('application/json').send('{ "a": 1 }');
    const text = await sut.post('/raw').type('text/plain').send('plain');

    // Then
    expect(json.text).toBe('{ "a": 1 }');
    expect(text.text).toBe('plain');
  });

  it('keeps no bytes without rawBody', async () => {
    // Given
    await create({});
    await app.init();

    // When
    const response = await request(app.getHttpServer()).post('/raw').send({ a: 1 });

    // Then
    expect(response.text).toBe('undefined');
  });

  it('parses nothing with bodyParser: false', async () => {
    // Given
    await create({ bodyParser: false });
    await app.init();

    // When
    const response = await request(app.getHttpServer()).post('/echo').send({ a: 1 });

    // Then
    expect(response.text).toBe('');
  });
});
