import { once } from 'node:events';
import { connect } from 'node:net';
import type { Socket } from 'node:net';
import { Readable } from 'node:stream';

import type { ArgumentsHost, INestApplication } from '@nestjs/common';
import { Body, Controller, HttpStatus, Module, Post } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BodyReader } from '../src/body-parser/body-reader.ts';
import { BunAdapter } from '../src/index.ts';
import type { BunHttpRequest, BunHttpResponse } from '../src/index.ts';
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
  const begin = (headers: readonly string[], path = '/'): Socket => {
    const client = connect(port, Loopback.host).pause();
    const lines = [`POST ${path} HTTP/1.1`, 'Host: h.test', 'Connection: close', ...headers];

    client.write(`${lines.join('\r\n')}\r\n\r\n`);

    return client;
  };

  const length = `Content-Length: ${part.length * partCount}`;
  const json = 'Content-Type: application/json';
  const listens = 'X-Listens: yes';
  const unreadable = 'its URL';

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
    [unreadable, [json, length], HttpStatus.BAD_REQUEST],
  ])('gets the answer when it is refused for %s', async (reason, headers, status) => {
    // Given
    const isChunked = headers.includes('Transfer-Encoding: chunked');
    const client = begin(headers, reason === unreadable ? '/%zz' : '/');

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

const buildEndless = (
  pull: (controller: ReadableStreamDefaultController<Uint8Array>) => void,
): Request =>
  new Request('http://h.test', {
    method: 'POST',
    headers: { connection: 'close' },
    body: new ReadableStream<Uint8Array>({ pull }, { highWaterMark: 0 }),
  });

describe('A body that a server in front has set', () => {
  it('stays when the URL cannot be read and the rest of it is dropped', async () => {
    // Given
    const app = await NestFactory.create(NotesModule, new BunAdapter(), { logger: false });
    const seen = Promise.withResolvers<unknown>();

    app.useGlobalFilters({
      catch: (_error: unknown, host: ArgumentsHost): void => {
        const http = host.switchToHttp();

        seen.resolve(http.getRequest<BunHttpRequest>().body);
        http.getResponse<BunHttpResponse>().status(HttpStatus.BAD_REQUEST).end();
      },
    });

    app
      .getHttpAdapter()
      .getHttpServer()
      .on('request', (request: BunHttpRequest) => {
        request.body = { of: 'the front' };
      });

    await app.listen(0, Loopback.host);

    // When
    await RawHttp.send(
      Loopback.readPort(app.getHttpServer()),
      `POST /%zz HTTP/1.1\r\nHost: x\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}`,
    );

    // Then
    expect(await seen.promise).toEqual({ of: 'the front' });
    await app.close();
  });
});

describe('The rest of a refused body', () => {
  const partOfRest = new Uint8Array(2 ** 20);

  const ways: [string, (request: Request) => Promise<unknown>][] = [
    ['by its length', (request): Promise<unknown> => BodyReader.drop(request)],
    [
      'by its size',
      (request): Promise<unknown> => BodyReader.read(request, null, 1).catch(() => null),
    ],
  ];

  afterEach(() => {
    jest.useRealTimers();
  });

  it.each(ways)('is read up to 100 MB when it is refused %s', async (_how, read) => {
    // Given
    let pulled = 0;

    const sut = buildEndless((controller) => {
      pulled++;
      controller.enqueue(partOfRest);
    });

    // When
    await read(sut);

    // Then
    expect(pulled).toBeWithin(100, 105);
  });

  it('stays with who holds its reader', async () => {
    // Given
    const sut = buildEndless(() => undefined);

    sut.body?.getReader();

    // When / Then
    await expect(BodyReader.drop(sut)).resolves.toBeUndefined();
  });

  it.each<[string, Record<string, string>, number]>([
    ['at once', {}, Infinity],
    ['after 100 MB', { connection: 'close' }, Infinity],
    ['after 10 seconds', { connection: 'close' }, 1],
  ])('may fail to stop %s', async (_when, headers, partsLeft) => {
    // Given
    jest.useFakeTimers();

    const failed = jest.fn();
    const isPending = Promise.withResolvers<void>();
    let pulled = 0;

    const source = new ReadableStream<Uint8Array>(
      {
        pull: (controller): void => {
          if (pulled++ < partsLeft) controller.enqueue(partOfRest);
          else isPending.resolve();
        },
        cancel: async (): Promise<void> => {
          isPending.resolve();

          throw new RangeError('of the source');
        },
      },
      { highWaterMark: 0 },
    );

    process.on('unhandledRejection', failed);

    // When
    const reading = BodyReader.read(
      new Request('http://h.test', { method: 'POST', headers, body: source }),
      null,
      1,
    );

    const outcome = reading.catch((error: unknown) => error);

    await isPending.promise;
    jest.advanceTimersByTime(10_000);
    jest.useRealTimers();
    await outcome;
    await Bun.sleep(5);
    process.off('unhandledRejection', failed);

    // Then
    expect(await outcome).toHaveProperty('message', 'request entity too large');
    expect(failed).not.toHaveBeenCalled();
  });

  it('is waited for 10 seconds when somebody else reads it', async () => {
    // Given
    jest.useFakeTimers();

    const over = jest.fn();

    // When
    const outlasted = BodyReader.outlast(new Readable({ read: (): void => undefined })).then(over);

    jest.advanceTimersByTime(9999);
    await Promise.resolve();

    // Then
    expect(over).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    await outlasted;
  });

  it.each(ways)('is waited for 10 seconds when it is refused %s', async (_how, read) => {
    // Given
    jest.useFakeTimers();

    const isPending = Promise.withResolvers<void>();
    let pulled = 0;

    const sut = buildEndless((controller) => {
      if (pulled++ === 0) controller.enqueue(partOfRest);
      else isPending.resolve();
    });

    // When
    const isRead = read(sut);

    await isPending.promise;
    jest.advanceTimersByTime(10_000);

    // Then
    await isRead;
    expect(pulled).toBe(2);
  });
});
