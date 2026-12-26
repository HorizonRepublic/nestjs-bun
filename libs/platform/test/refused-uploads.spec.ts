import { once } from 'node:events';
import { connect } from 'node:net';
import type { Socket } from 'node:net';

import type { INestApplication } from '@nestjs/common';
import { Body, Controller, HttpStatus, Module, Post } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BodyReader } from '../src/body-parser/body-reader.ts';
import { BunAdapter } from '../src/index.ts';
import type { BunHttpRequest } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';
import { RawHttp } from '../src/testing/raw-http.ts';

@Controller()
class NotesController {
  @Post()
  public add(@Body() body: unknown): unknown {
    return body;
  }
}

@Module({ controllers: [NotesController] })
class NotesModule {}

const part = Buffer.alloc(2 ** 20, 'x');
const partCount = 30;

const readAnswer = async (client: Socket): Promise<string> => {
  let received = '';

  client.on('data', (chunk) => {
    received += chunk.toString('latin1');
  });

  client.resume();
  await once(client, 'close');

  return received;
};

describe('A client that closes the connection and reads only once it has sent a refused body', () => {
  let app: INestApplication;
  let port: number;

  beforeAll(async () => {
    app = await NestFactory.create(NotesModule, new BunAdapter({ bodyTimeout: 2000 }), {
      logger: false,
    });

    app.use((request: BunHttpRequest, _response: unknown, next: () => void) => {
      if (request.headers['x-listens'] !== undefined) request.on('data', () => undefined);

      next();
    });

    await app.listen(0, Loopback.host);
    port = Loopback.readPort(app.getHttpServer());
  });

  afterAll(async () => {
    await app.close();
  });

  // Paused, as such a client does not look at what comes
  const begin = (headers: readonly string[]): Socket => {
    const client = connect(port, Loopback.host).pause();
    const lines = ['POST / HTTP/1.1', 'Host: h.test', 'Connection: close', ...headers];

    client.write(`${lines.join('\r\n')}\r\n\r\n`);

    return client;
  };

  const length = `Content-Length: ${part.length * partCount}`;
  const json = 'Content-Type: application/json';
  const listens = 'X-Listens: yes';

  it.each([
    ['its length', [json, length], HttpStatus.PAYLOAD_TOO_LARGE],
    ['its size in chunks', [json, 'Transfer-Encoding: chunked'], HttpStatus.PAYLOAD_TOO_LARGE],
    ['its encoding', [json, length, 'Content-Encoding: x'], HttpStatus.UNSUPPORTED_MEDIA_TYPE],
    ['its charset', [`${json}; charset=x`, length], HttpStatus.UNSUPPORTED_MEDIA_TYPE],
    ['its length, with a listener', [json, length, listens], HttpStatus.PAYLOAD_TOO_LARGE],
    [
      'its size in chunks, with a listener',
      [json, 'Transfer-Encoding: chunked', listens],
      HttpStatus.PAYLOAD_TOO_LARGE,
    ],
    [
      'its encoding, with a listener',
      [json, length, 'Content-Encoding: x', listens],
      HttpStatus.UNSUPPORTED_MEDIA_TYPE,
    ],
  ])('gets the answer when it is refused for %s', async (_reason, headers, status) => {
    // Given
    const isChunked = headers.includes('Transfer-Encoding: chunked');
    const client = begin(headers);

    for (let count = 0; count < partCount; count++) {
      if (isChunked) client.write(`${part.length.toString(16)}\r\n`);
      client.write(part);
      if (isChunked) client.write('\r\n');
    }

    // When: all of it is out
    await new Promise((resolve) => {
      client.write(isChunked ? '0\r\n\r\n' : '', resolve);
    });

    // Then
    expect(RawHttp.readStatus(await readAnswer(client))).toBe(status);
  });

  // In real time, as only Bun knows when it cuts a connection
  it('is cut when it stops in the middle', async () => {
    // Given
    const client = begin([json, length]);

    client.write(part);

    // When
    const answer = await readAnswer(client);

    // Then
    expect(answer).toBe('');
  }, 15_000);
});

describe('The rest of a refused body', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each<[string, (request: Request) => Promise<unknown>]>([
    ['refused by its length', async (request): Promise<unknown> => BodyReader.drop(request)],
    [
      'refused by its size',
      async (request): Promise<unknown> => BodyReader.read(request, null, 1).catch(() => null),
    ],
  ])('is not read for ever, %s', async (_how, read) => {
    // Given
    let time = 0;
    let pulled = 0;

    const endless = new ReadableStream<Uint8Array>({
      pull: (controller): void => {
        pulled++;
        time += 1000;
        controller.enqueue(new Uint8Array(16));
      },
    });

    jest.spyOn(performance, 'now').mockImplementation(() => time);

    // When
    await read(
      new Request('http://h.test', {
        method: 'POST',
        headers: { connection: 'close' },
        body: endless,
      }),
    );

    // Then
    expect(pulled).toBeWithin(10, 16);
  });
});
