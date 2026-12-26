import type { RawBodyRequest } from '@nestjs/common';
import {
  Body,
  Controller,
  HttpStatus,
  Module,
  Post,
  Req,
  UnprocessableEntityException,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import * as qs from 'qs';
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

  @Post('wrapped')
  public wrap(@Body() text: unknown): object {
    return { text };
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

  it.each<[string, (sut: NestBunApplication) => void]>([
    ['the limit of JSON', (sut): void => void sut.useBodyParser('json', { limit: '1mb' })],
    ['a parser for text', (sut): void => void sut.useBodyParser('text')],
  ])('leaves forms to middleware that comes after %s', async (_what, use) => {
    // Given
    await create({});
    use(app);

    app.use(async (incoming: BunHttpRequest, _response: unknown, next: () => void) => {
      incoming.body = { raw: Buffer.concat(await incoming.toArray()).toString() };
      next();
    });

    await app.init();

    // When
    const { body } = await request(app.getHttpServer()).post('/echo').type('form').send('a=1');

    // Then
    expect(body).toEqual({ raw: 'a=1' });
  });

  it('answers after request.destroy() of a parsed request, as on Node', async () => {
    // Given
    await create({});
    app.useBodyParser('json');

    app.use((incoming: BunHttpRequest, _response: unknown, next: () => void) => {
      incoming.destroy();
      next();
    });

    await app.init();

    // When
    const { status, body } = await request(app.getHttpServer()).post('/echo').send({ a: 1 });

    // Then
    expect([status, body]).toEqual([HttpStatus.CREATED, { a: 1 }]);
  });

  it('parses flat forms by default, and as the parser of the application does', async () => {
    // Given
    await create({});
    await app.init();

    const send = (): request.Test =>
      request(app.getHttpServer()).post('/echo').type('form').send('user[name]=John');

    // When
    const flat = await send();

    await app.close();
    await create({});
    app.useBodyParser('urlencoded', { parser: (text) => qs.parse(text) });
    await app.init();

    const nested = await send();

    // Then
    expect(flat.body).toEqual({ 'user[name]': 'John' });
    expect(nested.body).toEqual({ user: { name: 'John' } });
  });

  it.each<[string, () => never, number]>([
    [
      'an error',
      (): never => {
        throw new RangeError('Input depth exceeded');
      },
      HttpStatus.BAD_REQUEST,
    ],
    [
      'a broken escape',
      (): never => {
        throw new URIError('URI error');
      },
      HttpStatus.BAD_REQUEST,
    ],
    [
      'a mistake in the code',
      (): never => {
        throw new TypeError('no function');
      },
      HttpStatus.INTERNAL_SERVER_ERROR,
    ],
    [
      'an HttpException',
      (): never => {
        throw new UnprocessableEntityException();
      },
      HttpStatus.UNPROCESSABLE_ENTITY,
    ],
    [
      'an error with a status of its own',
      (): never => {
        throw Object.assign(new RangeError('later'), {
          status: 503,
          statusCode: 503,
          expose: true,
        });
      },
      HttpStatus.SERVICE_UNAVAILABLE,
    ],
  ])('answers %s of the parser of the application', async (_what, parser, status) => {
    // Given
    await create({});
    app.useBodyParser('urlencoded', { parser });
    await app.init();

    // When
    const response = await request(app.getHttpServer()).post('/echo').type('form').send('a=1');

    // Then
    expect(response.status).toBe(status);
  });

  it.each<[string, boolean, Record<string, string>, number]>([
    ['is too large', false, {}, 80],
    ['is too large, and middleware listens to it', true, {}, 80],
    ['has an unknown encoding', false, { 'content-encoding': 'zz' }, 10],
  ])('gives no later parser a body that %s', async (_what, isShared, headers, size) => {
    // Given
    const seen: string[] = [];

    await create({ bodyParser: false });

    if (isShared) {
      app.use((incoming: BunHttpRequest, _response: unknown, next: () => void) => {
        incoming.on('data', () => undefined);
        next();
      });
    }

    app.useBodyParser('json', { limit: 50 });

    app.use((error: Error, _request: unknown, _response: unknown, next: () => void) => {
      seen.push(error.name);
      next();
    });

    app.useBodyParser('text', { type: '*/*', limit: '1mb' });
    await app.listen(0, '127.0.0.1');

    // When: over a connection that stays open, as otherwise the body is read to its end
    const response = await fetch(`${await app.getUrl()}/wrapped`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(['x'.repeat(size)]),
    });

    // Then
    expect([response.status, await response.json()]).toEqual([HttpStatus.CREATED, {}]);
    expect(seen).toHaveLength(1);
  });

  it('leaves a body in a charset that one parser does not know to the next', async () => {
    // Given
    await create({ bodyParser: false });
    app.useBodyParser('json');

    app.use((_error: Error, _request: unknown, _response: unknown, next: () => void) => {
      next();
    });

    app.useBodyParser('text', { type: '*/*' });
    await app.listen(0, '127.0.0.1');

    // When
    const response = await fetch(`${await app.getUrl()}/wrapped`, {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=iso-8859-1' },
      body: '["a"]',
    });

    // Then
    expect(await response.json()).toEqual({ text: '["a"]' });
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
    const form = await sut.post('/raw').type('form').send('a=%31');

    // Then
    expect(json.text).toBe('{ "a": 1 }');
    expect(text.text).toBe('plain');
    expect(form.text).toBe('a=%31');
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

  // Without rawBody Bun decodes the text, with it we do
  it.each([
    ['a byte order mark', [0xef, 0xbb, 0xbf, 0x61], 'a'],
    ['two of them', [0xef, 0xbb, 0xbf, 0xef, 0xbb, 0xbf, 0x61], '\uFEFFa'],
    ['bytes that are no UTF-8', [0x61, 0xff, 0x62], 'a\uFFFDb'],
    ['a character that is cut off', [0x61, 0xe2, 0x82], 'a\uFFFD'],
    ['a NUL', [0x61, 0x00], 'a\0'],
  ])('reads text with %s the same with and without rawBody', async (_what, bytes, expected) => {
    // Given
    const read = async (rawBody: boolean): Promise<unknown> => {
      await create({ rawBody });
      app.useBodyParser('text');
      await app.init();

      const { body } = await request(app.getHttpServer())
        .post('/wrapped')
        .type('text/plain')
        .send(Buffer.from(bytes));

      return body;
    };

    // When
    const plain = await read(false);

    await app.close();

    // Then
    expect(plain).toEqual({ text: expected });
    expect(await read(true)).toEqual({ text: expected });
  });
});
