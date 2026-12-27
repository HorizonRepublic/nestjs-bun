import { once } from 'node:events';
import { connect } from 'node:net';

import { Controller, Get, Module, Post, Res } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';
import type { BunHttpResponse } from '@nestjs-bun/platform';

import { RunningApp } from '../../support/running-app.ts';

@Controller()
class LimitsController {
  @Get('stream')
  stream(@Res() response: BunHttpResponse) {
    response.setHeader('content-length', '8');
    response.write('part');
    setImmediate(() => response.end('part'));
  }

  @Get('status')
  status(@Res() response: BunHttpResponse) {
    response.status(Number('799')).send('unknown');
  }

  @Get('text')
  text(@Res() response: BunHttpResponse) {
    Object.assign(response, { statusMessage: 'Fine' }).send('ok');
  }

  @Post('upload')
  upload() {
    return 'taken';
  }
}

@Module({ controllers: [LimitsController] })
class LimitsModule {}

// What the page says of Bun: a line leaves the page when its test fails with a new version
describe('FAQ / Limits of Bun', () => {
  let app: RunningApp;

  beforeAll(async () => {
    app = await RunningApp.start(
      await NestFactory.create(LimitsModule, new BunAdapter(), { logger: false }),
    );
  });

  afterAll(async () => {
    await app[Symbol.asyncDispose]();
  });

  const ask = async (request: string): Promise<string> => {
    const client = connect(Number(new URL(app.url).port), '127.0.0.1');

    client.write(`${request}\r\nHost: cats\r\nConnection: close\r\n\r\n`);

    let answer = '';

    client.on('data', (part) => {
      answer += String(part);
    });

    await once(client, 'close');

    return answer;
  };

  it('sends a stream in chunks, without its length', async () => {
    const answer = await ask('GET /stream HTTP/1.1');

    expect(answer).toMatch(/transfer-encoding: chunked/i);
    expect(answer).not.toMatch(/content-length/i);
  });

  it('sends no status from 600 on, and only the usual text of one', async () => {
    expect(await ask('GET /status HTTP/1.1')).toStartWith('HTTP/1.1 500 ');
    expect(await ask('GET /text HTTP/1.1')).toStartWith('HTTP/1.1 200 OK');
  });

  it('refuses a body above 128 MB before the application', async () => {
    const answer = await ask(
      `POST /upload HTTP/1.1\r\nContent-Length: ${128 * 2 ** 20 + 1}`,
    );

    expect(answer).toStartWith('HTTP/1.1 413 ');
    expect(answer).toEndWith('\r\n\r\n');
  });

  it('refuses long and many headers', async () => {
    const many = Array.from({ length: 210 }, (_, index) => `X-${index}: 1`).join(
      '\r\n',
    );

    expect(
      await ask(`GET /text HTTP/1.1\r\nX: ${'x'.repeat(17_000)}`),
    ).toStartWith('HTTP/1.1 431');
    expect(await ask(`GET /text HTTP/1.1\r\n${many}`)).toStartWith(
      'HTTP/1.1 431',
    );
  });
});
