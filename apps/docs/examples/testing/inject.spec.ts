import {
  Controller,
  Get,
  Module,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';
import type {
  BunHttpRequest,
  BunHttpResponse,
  NestBunApplication,
} from '@nestjs-bun/platform';

@Controller()
class ProbeController {
  @Get('headers')
  showHeaders(@Req() { headers, query }: BunHttpRequest) {
    return { headers, query };
  }

  @Get('cookie')
  setCookie(@Res({ passthrough: true }) response: BunHttpResponse) {
    response.cookie('favorite', 'Tom');

    return 'ok';
  }

  @Get('file')
  sendFile() {
    return new StreamableFile(Buffer.from('0123456789'));
  }

  @Get('parts')
  async *sendParts() {
    yield 'Tom';
    await Promise.resolve();
    yield 'Mia';
  }
}

@Module({ controllers: [ProbeController] })
class AppModule {}

describe('inject()', () => {
  let app: NestBunApplication;

  beforeAll(async () => {
    app = await NestFactory.create(AppModule, new BunAdapter(), {
      abortOnError: false,
      logger: false,
    });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('builds a request call by call', async () => {
    const response = await app.inject().get('/headers').query({ page: '2' });

    expect(response.json()).toEqual({
      headers: { host: 'localhost:80' },
      query: { page: '2' },
    });
  });

  it('joins a header that is a list', async () => {
    const response = await app.inject({
      url: '/headers',
      headers: { 'x-cats': ['Tom', 'Mia'] },
    });

    expect(response.json()).toMatchObject({ headers: { 'x-cats': 'Tom, Mia' } });
  });

  it('gives cookies as a list, and parsed', async () => {
    const { headers, cookies } = await app.inject('/cookie');

    expect(headers['set-cookie']).toEqual(['favorite=Tom; Path=/']);
    expect(cookies).toEqual([
      expect.objectContaining({ name: 'favorite', value: 'Tom' }),
    ]);
  });

  it('answers no range, and gives the length of an answer in parts', async () => {
    const file = await app.inject({
      url: '/file',
      headers: { range: 'bytes=0-1' },
    });

    expect([file.statusCode, file.body]).toEqual([200, '0123456789']);
    expect((await app.inject('/parts')).headers['content-length']).toBe('6');
  });

  it.each(['simulate', 'signal', 'server', 'validate', 'payloadAsStream'])(
    'refuses the option %s',
    (name) => {
      expect(() => app.inject({ url: '/cookie', [name]: true })).toThrow(name);
    },
  );
});
