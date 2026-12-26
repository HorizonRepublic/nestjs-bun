import { once } from 'node:events';
import { connect } from 'node:net';
import type { Socket } from 'node:net';
import { finished, pipeline, Readable, Writable } from 'node:stream';
import { finished as finishStream, pipeline as passOn } from 'node:stream/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { gzipSync } from 'node:zlib';

import type { INestApplication } from '@nestjs/common';
import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Logger,
  Module,
  Post,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FileInterceptor } from '@nestjs/platform-express';

import request from 'supertest';

import { BunAdapter } from '../src/adapters/bun.adapter.ts';
import type { BunHttpRequest, BunHttpResponse, NestBunApplication } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';
import { TestingApp } from '../src/testing/testing-app.ts';
import { TestingRequest } from '../src/testing/testing-request.ts';

type Act = (request: BunHttpRequest, response: BunHttpResponse) => void | Promise<void>;

interface UploadedText {
  readonly originalname: string;
  readonly buffer: Buffer;
}

// Without a length, as nobody knows it before the end
const sendInParts = async function* sendInParts(
  text: string | Buffer,
): AsyncGenerator<string | Buffer> {
  yield text.slice(0, 5);
  await wait(5);
  yield text.slice(5);
};

const createSlowParts = async function* createSlowParts(): AsyncGenerator<string> {
  for (let index = 0; index < 6; index++) {
    yield '.';
    // oxlint-disable-next-line no-await-in-loop -- one part after another
    await wait(40);
  }
};

// As "finalhandler" does with "on-finished"
const answerAtEnd = (
  error: unknown,
  incoming: BunHttpRequest,
  response: BunHttpResponse,
  _next: unknown,
): void => {
  const answer = (): void => {
    response.status(Number(Reflect.get(Object(error), 'status'))).end();
  };

  if (incoming.complete && !incoming.readable) answer();
  else incoming.once('end', answer).resume();
};

// Resolved by the handler that never answers
let isWaiting = Promise.withResolvers<void>();

@Controller()
class UploadsController {
  @Get('health')
  public check(): string {
    return 'ok';
  }

  @Post('upload')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 } }))
  public upload(@UploadedFile() file: UploadedText, @Body() fields: unknown): object {
    return { name: file.originalname, text: file.buffer.toString(), fields };
  }

  @Post('parsed')
  public async read(@Req() incoming: BunHttpRequest, @Body() body: unknown): Promise<object> {
    const { readable, complete } = incoming;

    return { body, readable, complete, rest: (await incoming.toArray()).length };
  }

  @Post('unread')
  public skip(): string {
    return 'ok';
  }

  @Post('waiting')
  public async wait(@Req() incoming: BunHttpRequest): Promise<string> {
    await Reflect.get(incoming, 'reading');

    return 'ok';
  }

  @Post('late')
  public late(): Promise<void> {
    isWaiting.resolve();

    return Promise.withResolvers<void>().promise;
  }

  @Post('finished')
  public async finish(@Req() incoming: BunHttpRequest, @Body() body: unknown): Promise<object> {
    await finishStream(incoming);

    return { body, readableEnded: incoming.readableEnded };
  }
}

@Module({ controllers: [UploadsController] })
class UploadsModule {}

// A body that is announced and never comes in full
const beginUpload = (port: number): Socket => {
  const client = connect(port, Loopback.host);

  client.write('POST /stream HTTP/1.1\r\nHost: x\r\nContent-Length: 100\r\n\r\nabc');

  return client;
};

describe('BunHttpRequest as a stream', () => {
  let app: INestApplication;
  let aborted = false;
  let listeners = 0;

  beforeEach(async () => {
    app = await TestingApp.create(UploadsController);
    isWaiting = Promise.withResolvers<void>();
  });

  afterEach(async () => {
    await app.close();
  });

  const answerWith = async (act: Act): Promise<number> => {
    app.use('/stream', act);
    await app.listen(0, Loopback.host);

    return Number(new URL(await app.getUrl()).port);
  };

  // Middleware that comes before the parsers and the routes
  const startBehind = async (listen: (incoming: BunHttpRequest) => void): Promise<string> => {
    await app.close();
    app = await NestFactory.create(UploadsModule, new BunAdapter(), { logger: false });

    app.use((incoming: BunHttpRequest, _response: unknown, next: () => void) => {
      listen(incoming);
      next();
    });

    await app.listen(0, Loopback.host);

    return app.getUrl();
  };

  describe('an upload through multer', () => {
    it('gives the handler the file and the fields', async () => {
      // When
      const { body } = await request(app.getHttpServer())
        .post('/upload')
        .field('title', 'x')
        .attach('file', Buffer.from('text'), 'a.txt');

      // Then
      expect(body).toEqual({ name: 'a.txt', text: 'text', fields: { title: 'x' } });
    });

    it('answers 413 for a file past the limit', async () => {
      // When
      const { status } = await request(app.getHttpServer())
        .post('/upload')
        .attach('file', Buffer.from('more than ten'), 'a.txt');

      // Then
      expect(status).toBe(HttpStatus.PAYLOAD_TOO_LARGE);
    });
  });

  describe('reading', () => {
    it.each<[string, Act]>([
      [
        'events',
        (incoming, response): void => {
          let text = '';

          incoming
            .setEncoding('utf8')
            .on('data', (part: string) => {
              text += part;
            })
            .on('end', () => response.send(text));
        },
      ],
      [
        'pipe()',
        (incoming, response): void => {
          incoming.pipe(response);
        },
      ],
      [
        'a loop',
        async (incoming, response): Promise<void> => {
          for await (const part of incoming) response.write(part);

          response.end();
        },
      ],
    ])('gives the body through %s', async (_way, act) => {
      // Given
      const text = 'part '.repeat(50_000);
      const port = await answerWith(act);

      // When
      const sut = await fetch(`http://${Loopback.host}:${port}/stream`, {
        method: 'POST',
        body: text,
      });

      // Then
      expect(await sut.text()).toBe(text);
    });

    it.each<[string, Act]>([
      [
        'a loop that is left early',
        async (incoming, response): Promise<void> => {
          let size = 0;

          for await (const part of incoming) {
            size += part.length;
            if (size > 0) break;
          }

          response.status(HttpStatus.PAYLOAD_TOO_LARGE).send(size > 0);
        },
      ],
      [
        'a loop that is left early, and a wait',
        async (incoming, response): Promise<void> => {
          for await (const part of incoming) if (part.length > 0) break;

          await wait(20);
          response.status(HttpStatus.PAYLOAD_TOO_LARGE).send(true);
        },
      ],
      [
        'a pipeline that fails',
        (incoming, response): void => {
          const refuse = new Writable({
            write: (_part, _encoding, callback): void => {
              callback(new RangeError('too large'));
            },
          });

          pipeline(incoming, refuse, () => {
            response.status(HttpStatus.PAYLOAD_TOO_LARGE).send(true);
          });
        },
      ],
    ])('still answers after %s', async (_way, act) => {
      // Given
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      const port = await answerWith(act);

      // When
      const sut = await fetch(`http://${Loopback.host}:${port}/stream`, {
        method: 'POST',
        body: 'x'.repeat(300_000),
      });

      // Then
      expect(sut.status).toBe(HttpStatus.PAYLOAD_TOO_LARGE);
      expect(await sut.json()).toBe(true);
      await wait(20);
      expect(warn).not.toHaveBeenCalled();
      warn.mockRestore();
    });

    it('is a Readable that ends at once without a body', async () => {
      // Given
      const seen: unknown[] = [];

      const port = await answerWith((incoming, response) => {
        seen.push(incoming instanceof Readable, incoming.complete);

        incoming.resume().on('close', () => {
          seen.push(incoming.readableEnded, incoming.aborted);
          response.end();
        });
      });

      // When
      await fetch(`http://${Loopback.host}:${port}/stream`);

      // Then
      expect(seen).toEqual([true, true, true, false]);
    });

    it('is at its end after a parser has read the body', async () => {
      // When
      const { body } = await request(app.getHttpServer()).post('/parsed').send({ a: 1 });

      // Then
      expect(body).toEqual({ body: { a: 1 }, readable: false, complete: true, rest: 0 });
    });

    it('leaves the body to middleware that read it before the parsers', async () => {
      // Given: app.use() before init() runs before the parsers
      await app.close();
      app = await NestFactory.create(UploadsModule, new BunAdapter(), { logger: false });

      app.use('/parsed', async (incoming: BunHttpRequest, _response: unknown, next: () => void) => {
        const parts = await incoming.toArray();

        incoming.body = { mine: Buffer.concat(parts).toString() };
        next();
      });

      await app.init();

      // When
      const { body } = await request(app.getHttpServer()).post('/parsed').send({ a: 1 });

      // Then
      expect(body).toHaveProperty('body', { mine: '{"a":1}' });
    });

    it.each<[string, (incoming: BunHttpRequest, seen: string[]) => void]>([
      [
        'data',
        (incoming, seen): void => {
          incoming.on('data', (part) => seen.push(String(part)));
        },
      ],
      [
        'decoded data',
        (incoming, seen): void => {
          incoming.setEncoding('utf8').on('data', (part) => seen.push(String(part)));
        },
      ],
      [
        'pipe()',
        (incoming, seen): void => {
          incoming.pipe(
            new Writable({
              write: (part, _encoding, callback): void => {
                seen.push(String(part));
                callback();
              },
            }),
          );
        },
      ],
    ])(
      'shares the body between middleware that waits for %s and a parser',
      async (_way, listen) => {
        // Given: as a signature check does, which calls next() at once
        const seen: string[] = [];

        await app.close();
        app = await NestFactory.create(UploadsModule, new BunAdapter(), { logger: false });

        app.use((incoming: BunHttpRequest, _response: unknown, next: () => void) => {
          listen(incoming, seen);
          next();
        });

        await app.init();

        // When
        const { body } = await request(app.getHttpServer()).post('/parsed').send({ a: 1 });

        // Then
        expect(body).toHaveProperty('body', { a: 1 });
        expect(seen.join('')).toBe('{"a":1}');
      },
    );

    it('shares it also with middleware that awaits something before next()', async () => {
      // Given
      const seen: string[] = [];

      await app.close();
      app = await NestFactory.create(UploadsModule, new BunAdapter(), { logger: false });

      app.use(async (incoming: BunHttpRequest, _response: unknown, next: () => void) => {
        incoming.on('data', (part) => seen.push(String(part)));
        await Promise.resolve();
        next();
      });

      await app.init();

      // When
      const { body } = await request(app.getHttpServer()).post('/parsed').send({ a: 1 });

      // Then
      expect(body).toHaveProperty('body', { a: 1 });
      expect(seen.join('')).toBe('{"a":1}');
    });

    it.each<[string, (incoming: BunHttpRequest) => unknown, unknown]>([
      [
        'sets a body',
        (incoming): void => {
          incoming.body = { mine: 1 };
        },
        { mine: 1 },
      ],
      ['reads the stream and sets none', (incoming): unknown => incoming.toArray(), undefined],
      ['reads the web request', (incoming): unknown => incoming.webRequest.text(), undefined],
    ])('leaves alone what middleware %s', async (_way, act, expected) => {
      // Given
      await app.close();
      app = await NestFactory.create(UploadsModule, new BunAdapter(), { logger: false });

      app.use(async (incoming: BunHttpRequest, _response: unknown, next: () => void) => {
        await act(incoming);
        next();
      });

      await app.init();

      // When
      const { status, body } = await request(app.getHttpServer()).post('/parsed').send({ a: 1 });

      // Then
      expect(status).toBe(HttpStatus.CREATED);
      expect(body.body).toEqual(expected);
    });

    it.each<[string, Act, number, unknown]>([
      [
        'answers 400 when middleware has kept a part of the body',
        async (incoming): Promise<void> => {
          await once(incoming, 'readable');
          incoming.read(2);
        },
        HttpStatus.BAD_REQUEST,
        undefined,
      ],
      [
        'parses a body that middleware has paused and put back',
        async (incoming): Promise<void> => {
          const [part] = await once(incoming, 'data');

          incoming.pause();
          incoming.unshift(part);
        },
        HttpStatus.CREATED,
        { a: 1 },
      ],
      [
        'parses a body that middleware has looked at and put back',
        async (incoming): Promise<void> => {
          await once(incoming, 'readable');
          incoming.unshift(incoming.read());
        },
        HttpStatus.CREATED,
        { a: 1 },
      ],
    ])('%s, also in chunks', async (_what, act, status, expected) => {
      // Given
      await app.close();
      app = await NestFactory.create(UploadsModule, new BunAdapter(), { logger: false });

      app.use(async (incoming: BunHttpRequest, response: BunHttpResponse, next: () => void) => {
        await act(incoming, response);
        next();
      });

      await app.listen(0, Loopback.host);

      const url = `${await app.getUrl()}/parsed`;
      const headers = { 'content-type': 'application/json' };

      // The rest is JSON as well, so only its size tells
      const text = '  {"a":1}';

      // When: with its length, and in chunks without one
      const answers = await Promise.all(
        [text, new Response(sendInParts(text)).body].map(async (body) => {
          const response = await fetch(url, { method: 'POST', headers, body });
          const parsed: { body?: unknown } = Object(await response.json());

          return [response.status, parsed.body];
        }),
      );

      // Then
      expect(answers).toEqual([
        [status, expected],
        [status, expected],
      ]);
    });

    it.each<[string, string[]]>([
      ['nothing', []],
      ['a listener for "close"', ['close']],
      ['a listener for "end"', ['end']],
      ['a listener for "data"', ['data']],
    ])('is finished in a handler, after %s in middleware', async (_name, names) => {
      // Given
      const url = await startBehind((incoming) => {
        for (const name of names) incoming.on(name, () => undefined);
      });

      // When
      const { body } = await request(url).post('/finished').send({ a: 1 });

      // Then
      expect(body).toEqual({ body: { a: 1 }, readableEnded: true });
    });

    it('tells middleware once a parser has read the body', async () => {
      // Given
      const events: string[] = [];

      const url = await startBehind((incoming) => {
        incoming.on('end', () => {
          events.push('end');
        });

        finished(incoming, (error) => {
          events.push(`finished ${error?.message ?? 'well'}`);
        });
      });

      // When
      await request(url).post('/finished').send({ a: 1 });

      // Then
      expect(events).toEqual(['end', 'finished well']);
    });

    it('gives late listeners the bytes as they were sent, and the handler what they mean', async () => {
      // Given: a byte order mark, and a byte that is no UTF-8
      const sent = Buffer.from([0xef, 0xbb, 0xbf, ...Buffer.from('{"a":"'), 0xff, 0x22, 0x7d]);
      const received = Promise.withResolvers<Buffer>();

      await app.close();
      app = await NestFactory.create(UploadsModule, new BunAdapter(), { logger: false });

      app.use((incoming: BunHttpRequest, _response: unknown, next: () => void) => {
        next();
        incoming.once('data', received.resolve);
      });

      await app.listen(0, Loopback.host);

      // When
      const sut = await fetch(`${await app.getUrl()}/finished`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: sent,
      });

      // Then
      expect(await sut.json()).toMatchObject({ body: { a: '\uFFFD' } });
      expect((await received.promise).toString('hex')).toBe(sent.toString('hex'));
    });

    it.each<[string, string, boolean]>([
      ['at once', 'text', false],
      ['in the next tick', 'text', true],
      ['at once', 'bytes', false],
    ])('gives the body to one who listens %s after next(), as %s', async (_when, kind, isLater) => {
      // Given
      const isDone = Promise.withResolvers<string>();

      await app.close();

      app = await NestFactory.create(UploadsModule, new BunAdapter(), {
        logger: false,
        rawBody: kind === 'bytes',
      });

      app.use((incoming: BunHttpRequest, _response: unknown, next: () => void) => {
        next();

        const listen = (): void => {
          let text = '';

          incoming.on('data', (part: Buffer) => {
            text += part.toString();
          });

          incoming.on('end', () => {
            isDone.resolve(text);
          });
        };

        if (isLater) process.nextTick(listen);
        else listen();
      });

      await app.listen(0, Loopback.host);

      // When
      const { body } = await request(await app.getUrl())
        .post('/finished')
        .send({ a: 1 });

      // Then
      expect(body).toMatchObject({ body: { a: 1 } });
      expect(await isDone.promise).toBe('{"a":1}');
    });

    it.each<[string, (incoming: BunHttpRequest) => Promise<unknown>]>([
      [
        'events',
        (incoming): Promise<unknown> =>
          once(
            incoming.on('data', () => undefined),
            'end',
          ),
      ],
      ['a loop', (incoming): Promise<unknown> => incoming.toArray()],
      ['finished()', (incoming): Promise<unknown> => finishStream(incoming.resume())],
    ])('ends for %s that begin after next(), though the answer is out', async (_name, read) => {
      // Given
      const isRead = Promise.withResolvers<unknown>();

      await app.close();
      app = await NestFactory.create(UploadsModule, new BunAdapter(), { logger: false });

      app.use((incoming: BunHttpRequest, _response: unknown, next: () => void) => {
        next();
        read(incoming).then(isRead.resolve, isRead.reject);
      });

      await app.listen(0, Loopback.host);

      // When
      await request(await app.getUrl())
        .post('/unread')
        .send({ a: 1 });

      // Then
      expect(await isRead.promise.then(() => 'read')).toBe('read');
    });

    it.each<[string, (incoming: BunHttpRequest) => Promise<unknown>]>([
      ['a loop', (incoming): Promise<unknown> => incoming.toArray()],
      ['finished()', (incoming): Promise<unknown> => finishStream(incoming)],
      [
        '"close"',
        (incoming): Promise<unknown> =>
          once(
            incoming.on('data', () => undefined),
            'close',
          ),
      ],
      [
        'a pipeline',
        (incoming): Promise<unknown> =>
          passOn(
            incoming,
            new Writable({
              write: (_a, _b, done): void => {
                done();
              },
            }),
          ),
      ],
    ])('answers a handler that waits for %s of middleware', async (_name, read) => {
      // Given
      await app.close();
      app = await NestFactory.create(UploadsModule, new BunAdapter(), { logger: false });

      app.use((incoming: BunHttpRequest, _response: unknown, next: () => void) => {
        Object.assign(incoming, { reading: read(incoming) });
        next();
      });

      await app.listen(0, Loopback.host);

      // When
      const { status } = await request(await app.getUrl())
        .post('/waiting')
        .send({ a: 1 });

      // Then
      expect(status).toBe(HttpStatus.CREATED);
    });

    it('fails a late reader when the answer is out before the parser is done', async () => {
      // Given
      const outcome = Promise.withResolvers<string>();

      await app.close();
      app = await NestFactory.create(UploadsModule, new BunAdapter(), { logger: false });

      app.use((incoming: BunHttpRequest, response: BunHttpResponse, next: () => void) => {
        next();
        response.end();

        for (const name of ['end', 'error']) {
          incoming.on(name, () => {
            outcome.resolve(name);
          });
        }

        incoming.resume();
      });

      await app.listen(0, Loopback.host);

      // When
      await request(await app.getUrl())
        .post('/unread')
        .send({ a: 1 });

      // Then: never neither of them
      expect(['end', 'error']).toContain(await outcome.promise);
    });

    it.each<[string, string[], Record<string, string>, string]>([
      ['a refused body', ['close'], { 'content-encoding': 'gzip' }, 'no gzip'],
      ['a refused body that is read', ['close', 'data'], { 'content-encoding': 'gzip' }, 'no gzip'],
      [
        'a refused body whose end is awaited',
        ['close', 'end'],
        { 'content-encoding': 'gzip' },
        'no gzip',
      ],
      ['a body that is parsed', ['close'], {}, '{}'],
      ['a body that is parsed and read', ['close', 'data', 'end'], {}, '{}'],
    ])('closes with the answer after %s', async (_name, names, headers, body) => {
      // Given
      const isClosed = Promise.withResolvers<string>();

      await app.close();
      app = await NestFactory.create(UploadsModule, new BunAdapter(), { logger: false });

      app.use((incoming: BunHttpRequest, _response: unknown, next: () => void) => {
        next();

        for (const name of names) {
          incoming.on(name, () => {
            if (name === 'close') isClosed.resolve(name);
          });
        }
      });

      await app.listen(0, Loopback.host);

      // When
      const sut = await fetch(`${await app.getUrl()}/unread`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body,
      });

      // Then
      await sut.text();
      expect(await isClosed.promise).toBe('close');
    });

    it('closes when the answer is out before the parser is done', async () => {
      // Given
      const isClosed = Promise.withResolvers<string>();

      await app.close();
      app = await NestFactory.create(UploadsModule, new BunAdapter(), { logger: false });

      app.use((incoming: BunHttpRequest, response: BunHttpResponse, next: () => void) => {
        incoming.on('close', () => {
          isClosed.resolve('close');
        });

        next();
        response.end();
      });

      await app.listen(0, Loopback.host);

      // When
      await request(await app.getUrl())
        .post('/unread')
        .send({ a: 1 });

      // Then
      expect(await isClosed.promise).toBe('close');
    });

    it('is finished in a handler for a body of no bytes', async () => {
      // Given
      const url = await startBehind(() => undefined);

      // When
      const sut = await fetch(`${url}/finished`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': '0' },
      });

      // Then
      expect(sut.status).toBe(HttpStatus.CREATED);
    });

    it('answers 413 for a body in chunks, also to one who listens late', async () => {
      // Given
      await app.close();
      app = await NestFactory.create(UploadsModule, new BunAdapter(), { logger: false });

      app.use((incoming: BunHttpRequest, _response: unknown, next: () => void) => {
        next();
        incoming.on('data', () => undefined).on('error', () => undefined);
      });

      await app.listen(0, Loopback.host);

      // When
      const sut = await fetch(`${await app.getUrl()}/unread`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: new Response(sendInParts(`["${'x'.repeat(200_000)}"]`)).body,
      });

      // Then
      expect(sut.status).toBe(HttpStatus.PAYLOAD_TOO_LARGE);
      await sut.text();
    });

    it.each<[string, (incoming: BunHttpRequest, tell: (error?: unknown) => void) => void]>([
      [
        'a listener of "end"',
        (incoming, tell): void =>
          void incoming.once('end', () => {
            tell();
          }),
      ],
      ['finished()', (incoming, tell): void => void finished(incoming, tell)],
    ])(
      'answers 413 for a body in chunks to %s that comes during the parse',
      async (_who, listen) => {
        // Given
        await app.close();

        const parsing = await NestFactory.create<NestBunApplication>(
          UploadsModule,
          new BunAdapter(),
          { logger: false },
        );

        const ended = Promise.withResolvers<unknown>();

        app = parsing;

        app.use((incoming: BunHttpRequest, _response: unknown, next: () => void) => {
          next();
          listen(incoming, ended.resolve);
        });

        parsing.useBodyParser('json');
        app.use(answerAtEnd);
        await app.listen(0, Loopback.host);

        // When
        const sut = await fetch(`${await app.getUrl()}/unread`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: new Response(sendInParts('x'.repeat(200_000))).body,
        });

        // Then
        expect(sut.status).toBe(HttpStatus.PAYLOAD_TOO_LARGE);
        expect(await ended.promise).toBeUndefined();
      },
    );

    it('tells of a client that leaves between the refusal of its body and the answer', async () => {
      // Given
      await app.close();

      const parsing = await NestFactory.create<NestBunApplication>(
        UploadsModule,
        new BunAdapter(),
        { logger: false },
      );

      const refused = Promise.withResolvers<void>();
      const aborted = Promise.withResolvers<boolean>();
      const failed = Promise.withResolvers<unknown>();

      app = parsing;

      app.use((incoming: BunHttpRequest, _response: unknown, next: () => void) => {
        incoming.on('error', failed.resolve);

        incoming.on('aborted', () => {
          aborted.resolve(true);
        });

        next();
      });

      parsing.useBodyParser('json');

      app.use((_error: unknown, _incoming: unknown, _response: unknown, _next: unknown) => {
        refused.resolve();
      });

      await app.listen(0, Loopback.host);

      const client = connect(Loopback.readPort(app.getHttpServer()), Loopback.host);

      client.write(
        'POST /unread HTTP/1.1\r\nHost: h.test\r\nContent-Type: application/json\r\n' +
          `Transfer-Encoding: chunked\r\n\r\n30d40\r\n${'x'.repeat(200_000)}\r\n`,
      );

      await refused.promise;

      // When
      client.destroy();

      // Then
      expect(await aborted.promise).toBeTrue();
      expect(await failed.promise).toMatchObject({ code: 'ECONNRESET' });
    });

    it('tells a late reader of a refused body in chunks that it has lost it', async () => {
      // Given
      await app.close();

      const parsing = await NestFactory.create<NestBunApplication>(
        UploadsModule,
        new BunAdapter(),
        { logger: false },
      );

      const outcome = Promise.withResolvers<unknown>();

      app = parsing;

      app.use((incoming: BunHttpRequest, _response: unknown, next: () => void) => {
        next();
        incoming.toArray().then(outcome.resolve, outcome.resolve);
      });

      parsing.useBodyParser('json');
      app.use(answerAtEnd);
      await app.listen(0, Loopback.host);

      // When
      const sut = await fetch(`${await app.getUrl()}/unread`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: new Response(sendInParts('x'.repeat(200_000))).body,
      });

      // Then
      expect(sut.status).toBe(HttpStatus.PAYLOAD_TOO_LARGE);
      expect(await outcome.promise).toMatchObject({ message: 'aborted' });
    });

    it.each([undefined, 'gzip'])(
      'answers 413 for a body in chunks to one who waits for its end first: encoding %p',
      async (encoding) => {
        // Given
        await app.close();

        const parsing = await NestFactory.create<NestBunApplication>(
          UploadsModule,
          new BunAdapter(),
          { logger: false },
        );

        app = parsing.useBodyParser('json');

        app.use(answerAtEnd);
        await app.listen(0, Loopback.host);

        const bytes = crypto
          .getRandomValues(new Uint8Array(2 ** 16))
          .toHex()
          .repeat(3);

        const body = encoding === undefined ? Buffer.from(bytes) : gzipSync(bytes, { level: 0 });

        // When
        const sut = await fetch(`${await app.getUrl()}/unread`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(encoding === undefined ? {} : { 'content-encoding': encoding }),
          },
          body: new Response(sendInParts(body)).body,
        });

        // Then
        expect(sut.status).toBe(HttpStatus.PAYLOAD_TOO_LARGE);
      },
    );

    it.each([
      ['a GET', 'get', '/health'],
      ['a body that nobody reads', 'post', '/unread'],
    ] as const)('ends %s with its answer', async (_name, method, path) => {
      // Given
      const isDone = Promise.withResolvers<void>();
      const events: string[] = [];

      const url = await startBehind((incoming) => {
        for (const name of ['end', 'close']) {
          incoming.on(name, () => {
            events.push(name);

            if (name === 'close') isDone.resolve();
          });
        }
      });

      // When
      const sending = request(url)[method](path);

      if (method === 'post') sending.type('application/x-other').send('text');

      await sending;
      await isDone.promise;

      // Then
      expect(events).toEqual(['end', 'close']);
    });

    it('goes on after an empty body that middleware has read', async () => {
      // Given
      await app.close();
      app = await NestFactory.create(UploadsModule, new BunAdapter(), { logger: false });

      app.use(async (incoming: BunHttpRequest, _response: unknown, next: () => void) => {
        await incoming.toArray();
        next();
      });

      await app.listen(0, Loopback.host);

      // When
      const sut = await fetch(`${await app.getUrl()}/parsed`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': '0' },
      });

      // Then
      expect(sut.status).toBe(HttpStatus.CREATED);
    });

    it('keeps the limit of a parser that shares the body', async () => {
      // Given
      await app.close();
      app = await NestFactory.create(UploadsModule, new BunAdapter(), { logger: false });

      app.use((incoming: BunHttpRequest, _response: unknown, next: () => void) => {
        incoming.resume();
        next();
      });

      await app.init();

      // When
      const { status } = await request(app.getHttpServer())
        .post('/parsed')
        .send({ text: 'x'.repeat(200_000) });

      // Then
      expect(status).toBe(HttpStatus.PAYLOAD_TOO_LARGE);
    });

    it('limits the time of each part, and lifts the limit after it', async () => {
      // Given
      const limits: number[] = [];

      const sut = TestingRequest.wrap(
        new Request('http://localhost/', { method: 'POST', body: 'abc' }),
        { timeout: (_request, seconds) => limits.push(seconds) },
      );

      // When
      const parts = await sut.toArray();

      sut.res.end();

      // Then
      expect(String(parts)).toBe('abc');
      expect(limits).toEqual([60, 0, 60, 0, 10]);
    });

    it('keeps the limit of a part that is awaited when the answer begins', async () => {
      // Given: a client that sends one part and goes silent
      const limits: number[] = [];

      const silent = new ReadableStream({
        start: (controller): void => {
          controller.enqueue(new TextEncoder().encode('abc'));
        },
      });

      const sut = TestingRequest.wrap(
        new Request('http://localhost/', { method: 'POST', body: silent }),
        { timeout: (_request, seconds) => limits.push(seconds) },
      );

      // When
      await once(sut, 'data');
      await wait(5);
      sut.res.write('progress');

      // Then
      expect(limits.at(-1)).toBe(60);
    });

    it('holds back a client that sends faster than the body is read', async () => {
      // Given
      const partSize = 1_000_000;
      const total = 50;
      let sent = 0;

      const isReading = Promise.withResolvers<BunHttpRequest>();

      const port = await answerWith((incoming, response) => {
        incoming.once('end', () => response.end());

        incoming.once('readable', () => {
          isReading.resolve(incoming);
        });
      });

      const client = connect(port, Loopback.host);

      client.write(
        `POST /stream HTTP/1.1\r\nHost: x\r\nContent-Length: ${partSize * total}\r\n\r\n`,
      );

      pipeline(
        Readable.from(
          (function* createParts(): Generator<Buffer> {
            for (; sent < total; sent++) yield Buffer.alloc(partSize);
          })(),
        ),
        client,
        () => undefined,
      );

      // When
      const incoming = await isReading.promise;

      await wait(200);

      // Then
      expect(sent).toBeLessThan(total);

      incoming.pipe(
        new Writable({
          write: (_part, _encoding, callback): void => {
            callback();
          },
        }),
      );

      await new Promise((resolve) => client.once('data', resolve));
      expect(sent).toBe(total);
      client.destroy();
    });
  });

  describe('a client that leaves', () => {
    it.each([
      ['while the body is read', (incoming: BunHttpRequest): unknown => incoming.resume()],
      ['before anything reads it', (): void => undefined],
    ])('ends the stream with "aborted", an error and "close" %s', async (_when, begin) => {
      // Given
      const seen: string[] = [];
      const started = Promise.withResolvers<void>();
      const isClosed = Promise.withResolvers<void>();

      const port = await answerWith((incoming) => {
        incoming.prependListener('aborted', () => seen.push('aborted'));
        incoming.on('error', (error: NodeJS.ErrnoException) => seen.push(String(error.code)));

        incoming.addListener('close', () => {
          seen.push(`close ${incoming.aborted}`);
          isClosed.resolve();
        });

        begin(incoming);
        started.resolve();
      });

      const client = beginUpload(port);

      await started.promise;
      await wait(20);

      // When
      client.destroy();
      await isClosed.promise;

      // Then
      expect(seen).toEqual(['aborted', 'ECONNRESET', 'close true']);
    });

    it('brings a request to an end whose client has left before the parser came', async () => {
      // Given
      const arrived = Promise.withResolvers<void>();
      const failed = Promise.withResolvers<unknown>();

      await app.close();

      const sut = await NestFactory.create<NestBunApplication>(UploadsModule, new BunAdapter(), {
        logger: false,
      });

      app = sut;

      app.use((incoming: BunHttpRequest, _response: unknown, next: () => void) => {
        incoming.on('end', () => undefined);
        incoming.on('close', next);
        arrived.resolve();
      });

      sut.useBodyParser('text');

      app.use((error: unknown, _incoming: unknown, response: BunHttpResponse, _next: unknown) => {
        failed.resolve(error);
        response.end();
      });

      await app.listen(0, Loopback.host);

      const client = connect(Number(new URL(await app.getUrl()).port), Loopback.host);

      client.write(
        'POST /stream HTTP/1.1\r\nHost: x\r\nContent-Type: text/plain\r\nContent-Length: 100\r\n\r\nabc',
      );

      await arrived.promise;

      // When
      client.destroy();

      // Then
      expect(await failed.promise).toMatchObject({ status: HttpStatus.BAD_REQUEST });
    });

    it('ends no process when nobody listens for the error', async () => {
      // Given
      const started = Promise.withResolvers<void>();
      const isClosed = Promise.withResolvers<void>();

      const port = await answerWith((incoming) => {
        incoming.on('close', isClosed.resolve).resume();
        started.resolve();
      });

      const client = beginUpload(port);

      await started.promise;
      client.destroy();
      await isClosed.promise;

      // When
      const sut = await fetch(`http://${Loopback.host}:${port}/health`);

      // Then
      expect(await sut.text()).toBe('ok');
    });
  });

  it('takes a reply after the client has left', async () => {
    // Given
    const replied = Promise.withResolvers<unknown>();
    const started = Promise.withResolvers<void>();

    const port = await answerWith((incoming, response) => {
      incoming.on('close', () => {
        try {
          replied.resolve(response.status(HttpStatus.BAD_REQUEST).json({}).statusCode);
        } catch (error) {
          replied.resolve(error);
        }
      });

      started.resolve();
    });

    const client = beginUpload(port);

    await started.promise;

    // When
    client.destroy();

    // Then
    expect(await replied.promise).toBe(HttpStatus.BAD_REQUEST);
  });

  it('still tells of a client that leaves once a parser has read the body', async () => {
    // Given
    const events: string[] = [];
    const isOver = Promise.withResolvers<void>();

    const url = await startBehind((incoming) => {
      incoming.on('aborted', () => {
        events.push('aborted');
      });

      incoming.on('close', () => {
        events.push('close');
        isOver.resolve();
      });
    });

    const leaving = new AbortController();

    const answer = fetch(`${url}/late`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
      signal: leaving.signal,
    }).catch(() => null);

    // When
    await isWaiting.promise;
    leaving.abort();
    await answer;
    await isOver.promise;

    // Then
    expect(events).toEqual(['aborted', 'close']);
  });

  it.each([
    ['a GET', { method: 'GET' }],
    [
      'a parsed POST',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' },
    ],
  ])(
    'shows as destroyed once the client of %s has left, though nobody listens',
    async (_name, init) => {
      // Given
      const states: boolean[] = [];
      const isSeen = Promise.withResolvers<void>();
      const hasBegun = Promise.withResolvers<void>();

      const port = await answerWith(async (incoming) => {
        states.push(incoming.destroyed);
        hasBegun.resolve();

        // oxlint-disable-next-line no-await-in-loop -- as a handler that works until the client leaves
        while (!incoming.destroyed) await wait(2);

        isSeen.resolve();
      });

      const leaving = new AbortController();

      const answer = fetch(`http://${Loopback.host}:${port}/stream`, {
        ...init,
        signal: leaving.signal,
      }).catch(() => null);

      await hasBegun.promise;

      // When
      leaving.abort();
      await isSeen.promise;
      await answer;

      // Then
      expect(states).toEqual([false]);
    },
  );

  it.each([
    ['unread', {}],
    ['parsed', { 'content-type': 'application/json' }],
  ])('shows at the first look that the client of an %s body has left', async (_kind, headers) => {
    // Given
    const hasBegun = Promise.withResolvers<void>();
    const hasLeft = Promise.withResolvers<void>();
    const seen = Promise.withResolvers<boolean>();

    await app.close();

    const parsing = await NestFactory.create<NestBunApplication>(UploadsModule, new BunAdapter(), {
      logger: false,
    });

    app = parsing.useBodyParser('json');

    app.use(async (incoming: BunHttpRequest) => {
      hasBegun.resolve();
      await hasLeft.promise;
      await wait(20);
      seen.resolve(incoming.destroyed);
    });

    await app.listen(0, Loopback.host);

    const leaving = new AbortController();

    const answer = fetch(await app.getUrl(), {
      method: 'POST',
      headers,
      body: '{}',
      signal: leaving.signal,
    }).catch(() => null);

    await hasBegun.promise;

    // When
    leaving.abort();
    await answer;
    hasLeft.resolve();

    // Then
    expect(await seen.promise).toBe(true);
  });

  it('takes a parsed body for ended after its client has left, whoever has looked before', async () => {
    // Given
    const hasBegun = Promise.withResolvers<void>();
    const outcome = Promise.withResolvers<string>();

    const url = await startBehind((incoming) => {
      incoming.on('close', () => {
        outcome.resolve(finishStream(incoming).then(() => 'ended'));
      });

      hasBegun.resolve();
    });

    const leaving = new AbortController();

    const answer = fetch(`${url}/late`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
      signal: leaving.signal,
    }).catch(() => null);

    await hasBegun.promise;
    await isWaiting.promise;

    // When
    leaving.abort();
    await answer;

    // Then
    expect(await outcome.promise).toBe('ended');
  });

  it('refuses a body whose client left in the middle, and gives the handler no empty one', async () => {
    // Given
    const status = Promise.withResolvers<number>();
    const hasPart = Promise.withResolvers<void>();
    const handled = jest.fn();

    await app.close();

    const parsing = await NestFactory.create<NestBunApplication>(UploadsModule, new BunAdapter(), {
      logger: false,
    });

    app = parsing;

    app.use(async (incoming: BunHttpRequest, response: BunHttpResponse, next: () => void) => {
      await once(incoming, 'data');
      incoming.pause();
      hasPart.resolve();
      response.once('close', () => setTimeout(next, 5));
    });

    parsing.useBodyParser('json');

    app.use((error: { statusCode?: number }, _q: unknown, _s: unknown, _next: unknown) => {
      status.resolve(error.statusCode ?? 0);
    });

    app.use(handled);
    await app.listen(0, Loopback.host);

    const client = connect(Number(new URL(await app.getUrl()).port), Loopback.host);

    client.write(
      'POST /parsed HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{"a"',
    );

    await hasPart.promise;

    // When
    client.destroy();

    // Then
    expect(await status.promise).toBe(HttpStatus.BAD_REQUEST);
    expect(handled).not.toHaveBeenCalled();
  });

  it('emits only "close" once an answer is out and nobody read the body', async () => {
    // Given
    const onAborted = jest.fn();
    const isClosed = Promise.withResolvers<void>();

    const port = await answerWith((incoming, response) => {
      incoming.on('aborted', onAborted).on('error', onAborted).on('close', isClosed.resolve);
      response.send('early');
    });

    // When
    const sut = await fetch(`http://${Loopback.host}:${port}/stream`, {
      method: 'POST',
      body: 'x',
    });

    await isClosed.promise;

    // Then
    expect(await sut.text()).toBe('early');
    expect(onAborted).not.toHaveBeenCalled();
  });

  it('tells when a reply made Bun drop the rest of the body', async () => {
    // Given
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const isClosed = Promise.withResolvers<void>();

    const port = await answerWith((incoming, response) => {
      incoming.once('data', () => response.send('early')).on('close', isClosed.resolve);
    });

    const client = beginUpload(port);

    // When
    await isClosed.promise;
    await wait(20);

    // Then
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
    client.destroy();
  });

  it('tells it once when middleware also listens to a body that a parser refuses', async () => {
    // Given
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const isClosed = Promise.withResolvers<void>();

    const origin = await startBehind((incoming) => {
      incoming.on('data', () => undefined).on('error', () => undefined);
      incoming.on('close', isClosed.resolve);
    });

    // When
    const sut = await fetch(`${origin}/upload`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify('x'.repeat(3_000_000)),
    });

    await isClosed.promise;
    await wait(20);

    // Then
    expect(sut.status).toBe(HttpStatus.PAYLOAD_TOO_LARGE);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('fails a body that is still read when its answer is out', async () => {
    // Given
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const outcome = Promise.withResolvers<string>();

    const port = await answerWith((incoming, response) => {
      incoming.on('data', () => undefined);

      incoming.on('end', () => {
        outcome.resolve('end');
      });

      incoming.on('error', ({ name }) => {
        outcome.resolve(name);
      });

      response.send('early');
    });

    const client = beginUpload(port);

    // When / Then
    expect(await outcome.promise).toBe('RequestAbortedError');
    warn.mockRestore();
    client.destroy();
  });

  it.each<[string, string]>([
    ['before', 'data'],
    ['after', 'data'],
    ['before', 'readable'],
    ['after', 'readable'],
  ])(
    'never ends a body as if it were empty for who listens %s a late reply to "%s"',
    async (order, event) => {
      // Given
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      const outcome = Promise.withResolvers<string>();

      const port = await answerWith(async (incoming, response) => {
        // As a handler that has looked something up
        await wait(2);
        if (order === 'after') response.send('done');

        incoming
          .on(event, () => undefined)
          .on('end', () => {
            outcome.resolve('end');
          })
          .on('error', ({ name }) => {
            outcome.resolve(name);
          });

        if (order === 'before') response.send('done');
      });

      // When
      const sut = await fetch(`http://${Loopback.host}:${port}/stream`, {
        method: 'POST',
        body: 'x'.repeat(1000),
      });

      // Then
      expect(await sut.text()).toBe('done');
      expect(await outcome.promise).toBe('RequestAbortedError');
      expect(warn).toHaveBeenCalledTimes(1);
      warn.mockRestore();
    },
  );

  it('warns once of a body whose reader has paused, and is lost with the answer', async () => {
    // Given
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const failed = Promise.withResolvers<Error>();

    const port = await answerWith((incoming, response) => {
      incoming.on('error', failed.resolve).once('data', () => {
        incoming.pause();
        setTimeout(() => response.send('done'), 20);
      });
    });

    // When
    await fetch(`http://${Loopback.host}:${port}/stream`, {
      method: 'POST',
      body: 'x'.repeat(3_000_000),
    });

    // Then
    expect(await failed.promise).toHaveProperty('name', 'RequestAbortedError');
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('is complete once a body that was left early is answered', async () => {
    // Given
    const seen = Promise.withResolvers<boolean[]>();

    const port = await answerWith(async (incoming, response) => {
      incoming.on('error', () => undefined);

      for await (const part of incoming) if (part.length > 0) break;

      const before = incoming.complete;

      response.once('close', () =>
        setImmediate(() => {
          seen.resolve([before, incoming.complete]);
        }),
      );

      response.send('done');
    });

    // When
    await fetch(`http://${Loopback.host}:${port}/stream`, {
      method: 'POST',
      body: 'x'.repeat(400_000),
    });

    // Then
    expect(await seen.promise).toEqual([false, true]);
  });

  it('is complete once its body is lost, or on-finished would wait for more for ever', async () => {
    // Given
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const lost = Promise.withResolvers<boolean>();

    const port = await answerWith((incoming, response) => {
      response.send('done');

      incoming
        .on('data', () => undefined)
        .on('error', () => {
          lost.resolve(incoming.complete);
        });
    });

    // When
    await fetch(`http://${Loopback.host}:${port}/stream`, { method: 'POST', body: 'x' });

    // Then
    expect(await lost.promise).toBeTrue();
    warn.mockRestore();
  });

  it('ends for who waits for that alone, also after the answer', async () => {
    // Given: as on-finished does for a parser that comes too late
    const ended = Promise.withResolvers<boolean>();

    const port = await answerWith((incoming, response) => {
      incoming.on('end', () => {
        ended.resolve(incoming.complete);
      });

      response.send('done');
    });

    // When
    await fetch(`http://${Loopback.host}:${port}/stream`, { method: 'POST', body: 'x' });

    // Then
    expect(await ended.promise).toBeTrue();
  });

  it('says nothing of a reply once the client has left', async () => {
    // Given
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const hasBegun = Promise.withResolvers<void>();
    const isClosed = Promise.withResolvers<void>();

    const port = await answerWith((incoming, response) => {
      incoming.once('data', () => {
        hasBegun.resolve();
      });

      incoming.on('close', () => {
        response.send('late');
        isClosed.resolve();
      });
    });

    const client = beginUpload(port);

    await hasBegun.promise;

    // When
    client.destroy();
    await isClosed.promise;
    await wait(20);

    // Then
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('cuts the connection with destroy(), whatever the status', async () => {
    // Given
    const port = await answerWith((incoming, response) => {
      response.status(Number.NaN);
      incoming.destroy();
      aborted = incoming.aborted;
    });

    // When
    const sut = fetch(`http://${Loopback.host}:${port}/stream`, { method: 'POST', body: 'x' });

    // Then
    await expect(sut).rejects.toThrow('closed');
    expect(aborted).toBe(true);
  });

  describe('setTimeout() of the response', () => {
    it('cuts an answer that takes too long', async () => {
      // Given
      const port = await answerWith((_incoming, response) => {
        response.setTimeout(20);
      });

      // When
      const sut = fetch(`http://${Loopback.host}:${port}/stream`, { method: 'POST', body: 'x' });

      // Then
      await expect(sut).rejects.toThrow('closed');
    });

    it('leaves it to a listener, and counts from the last part', async () => {
      // Given
      const onTimeout = jest.fn();

      const port = await answerWith(async (_incoming, response) => {
        response.setTimeout(1).setTimeout(60, onTimeout);

        for (let index = 0; index < 4; index++) {
          response.write('.');
          // oxlint-disable-next-line no-await-in-loop -- one part after another
          await wait(30);
        }

        const early = onTimeout.mock.calls.length;

        await wait(60);
        response.end(`${early} ${onTimeout.mock.calls.length}`);
      });

      // When
      const sut = await fetch(`http://${Loopback.host}:${port}/stream`);

      // Then
      expect(await sut.text()).toBe('....0 1');
    });

    it('counts the parts of the request too', async () => {
      // Given
      const port = await answerWith(async (incoming, response) => {
        // Less than all parts take together, but several times the pause between two
        incoming.setTimeout(200);

        const parts = await incoming.toArray();

        response.send(String(parts.length > 1));
      });

      // When
      const sut = await fetch(`http://${Loopback.host}:${port}/stream`, {
        method: 'POST',
        body: new Response(createSlowParts()).body,
      });

      // Then
      expect(await sut.text()).toBe('true');
    });

    it('stops counting once the answer is out', async () => {
      // Given
      const onTimeout = jest.fn();

      const port = await answerWith((_incoming, response) => {
        response.setTimeout(10, onTimeout).on('close', () => response.setTimeout(10));
        response.send('x');
      });

      // When
      await fetch(`http://${Loopback.host}:${port}/stream`);
      await wait(40);

      // Then
      expect(onTimeout).not.toHaveBeenCalled();
    });

    it('has no limit with 0', async () => {
      // Given
      const port = await answerWith(async (_incoming, response) => {
        for (let index = 0; index < 12; index++) response.setTimeout(10).setTimeout(0);
        listeners = response.listenerCount('close');
        await wait(40);
        response.end('x');
      });

      // When
      const sut = await fetch(`http://${Loopback.host}:${port}/stream`);

      // Then
      expect(await sut.text()).toBe('x');
      expect(listeners).toBe(1);
    });
  });
});
