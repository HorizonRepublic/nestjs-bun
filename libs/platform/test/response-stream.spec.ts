import { AsyncLocalStorage } from 'node:async_hooks';
import { once } from 'node:events';
import { connect } from 'node:net';
import { finished, pipeline, Readable, Stream } from 'node:stream';
import { setTimeout as wait } from 'node:timers/promises';
import { createGzip } from 'node:zlib';

import type { ArgumentsHost } from '@nestjs/common';
import { Controller, Get, HttpStatus, Logger, Module, Res } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '../src/adapters/bun.adapter.ts';
import { TimeLimits } from '../src/adapters/utils/time-limits.ts';
import type { BunHttpRequest, BunHttpResponse, NestBunApplication } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';
import { RawHttp } from '../src/testing/raw-http.ts';
import type { NextFunction } from '../src/types/route.ts';

type Act = (response: BunHttpResponse, request: BunHttpRequest) => void | Promise<void>;

const partSize = 65_536;

const failAfterFirst = async function* failAfterFirst(): AsyncGenerator<string> {
  yield 'first';
  await wait(5);

  throw new RangeError('the source broke');
};

@Controller()
class RepliesController {
  @Get('json')
  public json(): object {
    return { name: 'x' };
  }

  @Get('empty')
  public empty(): void {
    // No body
  }

  @Get('sent')
  public send(@Res() response: BunHttpResponse): void {
    response.type('html').send('<p>');
  }

  @Get('invalid')
  public sendInvalid(@Res() response: BunHttpResponse): void {
    response.status(Number.NaN).write('part');
  }

  @Get('broken')
  public break(@Res() response: BunHttpResponse): void {
    response.write('part');

    throw new RangeError('after the first part');
  }
}

@Module({ controllers: [RepliesController] })
class RepliesModule {}

describe('BunHttpResponse as a stream', () => {
  let app: NestBunApplication;
  let origin: string;
  let errors: ReturnType<typeof jest.spyOn>;

  beforeEach(async () => {
    errors = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    app = await NestFactory.create<NestBunApplication>(RepliesModule, new BunAdapter(), {
      logger: false,
    });
  });

  afterEach(async () => {
    errors.mockRestore();
    await app.close();
  });

  const listen = async (): Promise<void> => {
    await app.listen(0, Loopback.host);
    origin = Loopback.buildOrigin(app.getHttpServer());
  };

  const answerWith = async (act: Act): Promise<void> => {
    app.use('/stream', (request: BunHttpRequest, response: BunHttpResponse) => {
      void act(response, request);
    });

    await listen();
  };

  const readEnded = async (path: string): Promise<unknown[]> => {
    const sut = await fetch(`${origin}${path}`);

    return [sut.headers.get('x-ended'), sut.headers.get('content-type'), await sut.text()];
  };

  const readPort = (): number => Number(new URL(origin).port);

  describe('writing', () => {
    it('is an emitter whose methods work before there is a listener', async () => {
      // Given
      const seen: unknown[] = [];

      await answerWith((response) => {
        response.removeAllListeners().off('close', () => undefined);

        seen.push(
          response instanceof Stream,
          response.emit('none'),
          response.listenerCount('close'),
          response.eventNames(),
          response.req.eventNames(),
        );

        response.end();
      });

      // When
      await fetch(`${origin}/stream`);

      // Then
      expect(seen).toEqual([true, false, 0, [], []]);
    });

    it('sends the parts of write() with the head of writeHead()', async () => {
      // Given
      await answerWith((response) => {
        response.setHeader('x-kept', 'yes');

        response.writeHead(HttpStatus.CREATED, 'Fine', {
          'x-a': 1,
          'set-cookie': ['a=1', 'b=2'],
        });

        response.write('YQ==', 'base64');
        setTimeout(() => response.end(new TextEncoder().encode('b').buffer), 1);
      });

      // When
      const sut = await fetch(`${origin}/stream`);

      // Then
      expect(sut.status).toBe(HttpStatus.CREATED);
      expect(sut.headers.get('x-kept')).toBe('yes');
      expect(sut.headers.get('x-a')).toBe('1');
      expect(sut.headers.getSetCookie()).toEqual(['a=1', 'b=2']);
      expect(await sut.text()).toBe('ab');
    });

    it.each([
      ['flat', ['x-a', '1', 'x-a', '2']],
      ['flat, with a list as a value', ['x-a', ['1', '2']]],
      [
        'in pairs',
        [
          ['x-a', '1'],
          ['x-a', '2'],
        ] as const,
      ],
    ])('takes the headers of writeHead() as a list, %s', async (_kind, headers) => {
      // Given
      await answerWith((response) => {
        response.setHeader('x-a', 'replaced').writeHead(HttpStatus.OK, headers).end('x');
      });

      // When
      const sut = await fetch(`${origin}/stream`);

      // Then
      expect(sut.headers.get('x-a')).toBe('1, 2');
    });

    it.each([
      ['no reason', undefined, { 'x-b': '2' }],
      ['null as the reason', null, { 'x-b': '2' }],
      ['headers in both places, of which the last count', { 'x-a': '1' }, { 'x-b': '2' }],
    ])('takes the headers of writeHead() after %s', async (_case, reason, headers) => {
      // Given
      await answerWith((response) => {
        response.writeHead(HttpStatus.OK, reason, headers).end('x');
      });

      // When
      const sut = await fetch(`${origin}/stream`);

      // Then
      expect([sut.headers.get('x-a'), sut.headers.get('x-b')]).toEqual([null, '2']);
    });

    it('calls back in the async context of whoever wrote', async () => {
      // Given
      const user = new AsyncLocalStorage<string>();
      const seen: Record<string, unknown[]> = {};

      const note = (name: string) => (): void => {
        (seen[name] ??= []).push(user.getStore());
      };

      await answerWith((response) => {
        response.flushHeaders();

        for (const event of ['drain', 'finish', 'close']) response.on(event, note(event));

        user.run('first', () => {
          response.write(Buffer.alloc(partSize), note('write of the first'));
        });

        user.run('second', () => {
          response.write('b', () => {
            note('write of the second')();

            user.run('last', () => {
              response.end('c', note('end'));
            });
          });
        });
      });

      // When
      await (await fetch(`${origin}/stream`)).text();

      // Then
      expect(seen).toEqual({
        'write of the first': ['first'],
        'write of the second': ['second'],
        drain: ['second'],
        end: ['last'],
        finish: ['last'],
        close: ['last'],
      });
    });

    it.each<[string, Act, string]>([
      [
        'nothing',
        async (response): Promise<void> => {
          response.write('a');
          await wait(2);
          response.send();
        },
        'a',
      ],
      [
        'null after flushHeaders()',
        async (response): Promise<void> => {
          response.flushHeaders();
          await wait(2);
          response.send(null);
        },
        '',
      ],
      [
        'nothing, twice',
        (response): void => {
          response.end('a');
          response.send();
          response.send();
        },
        'a',
      ],
      [
        'a stream',
        (response): void => {
          response.type('text/csv').write('a');
          response.send(Readable.from(['b', 'c']));
        },
        'abc',
      ],
      [
        'a stream, after writeHead()',
        (response): void => {
          response.type('text/csv').writeHead(200);
          response.send(Readable.from(['b', 'c']));
        },
        'bc',
      ],
      [
        'a Blob',
        (response): void => {
          response.type('text/csv').write('a');
          response.send(new Blob(['bc'], { type: 'text/plain' }));
        },
        'abc',
      ],
    ])('goes on after its first part with a send() of %s', async (_what, act, expected) => {
      // Given
      let failure: unknown;

      await answerWith(async (response) => {
        try {
          await act(response, response.req);
        } catch (error) {
          failure = error;
          response.destroy();
        }
      });

      // When
      const sut = await fetch(`${origin}/stream`);

      // Then
      expect([sut.status, await sut.text()]).toEqual([200, expected]);
      expect(failure).toBeUndefined();
    });

    it('cuts an answer that a broken stream was to go on with', async () => {
      // Given
      await answerWith((response) => {
        response.type('text/csv').write('a');
        response.send(Readable.from(failAfterFirst()));
      });

      // When
      const sut = fetch(`${origin}/stream`).then((response) => response.text());

      // Then
      await expect(sut).rejects.toThrow('closed');
    });

    it.each<[string, () => Readable]>([
      [
        'has failed before',
        (): Readable =>
          new Readable({ read: (): void => undefined }).destroy(new TypeError('gone')),
      ],
      ['gives numbers', (): Readable => Readable.from([{ a: 1 }])],
    ])('cuts an answer that was to go on with a stream that %s', async (_what, open) => {
      // Given
      await answerWith(async (response) => {
        response.type('text/csv').write('a');

        const source = open().on('error', () => undefined);

        await wait(2);
        response.send(source);
      });

      // When
      const sut = fetch(`${origin}/stream`).then((response) => response.text());

      // Then
      await expect(sut).rejects.toThrow('closed');
    });

    it('refuses a stream once the status forbids a body', async () => {
      // Given
      const seen: unknown[] = [];

      await answerWith((response) => {
        response.type('text/csv').write('a');

        try {
          response.status(204).send(Readable.from(['b']));
        } catch (error) {
          seen.push(Reflect.get(Object(error), 'code'));
          response.end();
        }
      });

      // When
      await (await fetch(`${origin}/stream`)).text();

      // Then
      expect(seen).toEqual(['ERR_HTTP_HEADERS_SENT']);
    });

    it.each(['before', 'after'])(
      'releases a stream when the client leaves %s it is sent',
      async (when) => {
        // Given
        const source = new Readable({ read: (): void => undefined });
        const isLeft = Promise.withResolvers<void>();
        const leaving = new AbortController();

        await answerWith(async (response) => {
          response.type('text/csv').write('a');
          response.on('close', isLeft.resolve);
          if (when === 'before') await isLeft.promise;

          response.send(source);
        });

        // When
        const sut = await fetch(`${origin}/stream`, { signal: leaving.signal });

        leaving.abort();
        await sut.text().catch(() => undefined);
        await isLeft.promise;
        await wait(20);

        // Then
        expect(source.destroyed).toBeTrue();
      },
    );

    it('answers HEAD without waiting for the end of a stream', async () => {
      // Given
      await answerWith((response) => {
        response.type('text/csv').write('a');

        const source = new Readable({ read: (): void => undefined });

        source.push('b');
        response.send(source);
      });

      // When
      const { status } = await fetch(`${origin}/stream`, { method: 'HEAD' });

      // Then
      expect(status).toBe(200);
    });

    it('keeps the status of its answer when a late redirect is refused', async () => {
      // Given
      const seen: unknown[] = [];

      await answerWith((response) => {
        response.json({ a: 1 });

        try {
          response.redirect('/x');
        } catch {
          seen.push(response.statusCode);
        }
      });

      // When
      await fetch(`${origin}/stream`);

      // Then
      expect(seen).toEqual([200]);
    });

    it('fixes the headers with writeHead(), and refuses a second one', async () => {
      // Given
      const failures: string[] = [];

      const collect = (act: () => unknown): void => {
        try {
          act();
        } catch (error) {
          failures.push(String(error));
        }
      };

      await answerWith((response) => {
        response.writeHead(HttpStatus.OK);
        failures.push(String(response.headersSent));
        collect(() => response.setHeader('x-a', '1'));
        collect(() => response.writeHead(HttpStatus.OK));
        response.end('x');
      });

      // When
      const sut = await fetch(`${origin}/stream`);

      // Then
      expect(await sut.text()).toBe('x');

      expect(failures).toEqual([
        'true',
        expect.stringContaining('already sent'),
        expect.stringContaining('already sent'),
      ]);
    });

    it('sends the head at once with flushHeaders()', async () => {
      // Given
      const isRead = Promise.withResolvers<void>();

      await answerWith((response) => {
        response.setHeader('x-a', '1').flushHeaders();
        response.flushHeaders();
        void isRead.promise.then(() => response.end('late'));
      });

      // When
      const sut = await fetch(`${origin}/stream`);

      isRead.resolve();

      // Then
      expect(sut.headers.get('x-a')).toBe('1');
      expect(await sut.text()).toBe('late');
    });

    it('answers HEAD without the parts, and still tells about the end', async () => {
      // Given
      const isFinished = Promise.withResolvers<boolean>();

      await answerWith((response) => {
        response.setHeader('content-length', 2);

        pipeline(Readable.from(['a', 'b']), response, (error) => {
          isFinished.resolve(!error);
        });
      });

      // When
      const sut = await fetch(`${origin}/stream`, { method: 'HEAD' });

      // Then
      expect(sut.headers.get('content-length')).toBe('2');
      expect(await isFinished.promise).toBe(true);
    });

    it('answers HEAD with 500 when the handler gives up', async () => {
      // Given
      await answerWith((response) => {
        response.write('dropped');
        setTimeout(() => response.destroy(), 1);
      });

      // When
      const sut = await fetch(`${origin}/stream`, { method: 'HEAD' });

      // Then
      expect(sut.status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    });

    it('tells the handler of a HEAD request when the client leaves', async () => {
      // Given
      const started = Promise.withResolvers<void>();
      const isClosed = Promise.withResolvers<boolean>();

      await answerWith((response) => {
        response.on('close', () => {
          isClosed.resolve(response.writableFinished);
        });

        response.write('dropped');
        started.resolve();
      });

      const client = connect(readPort(), Loopback.host);

      client.write('HEAD /stream HTTP/1.1\r\nHost: x\r\n\r\n');
      await started.promise;

      // When
      client.destroy();

      // Then
      expect(await isClosed.promise).toBe(false);
    });

    it('answers a status that is not valid through the filters, also when write() finds out', async () => {
      // Given
      app.useGlobalFilters({
        catch: (_error: unknown, host: ArgumentsHost): void => {
          const response = host.switchToHttp().getResponse<BunHttpResponse>();

          response.status(HttpStatus.BAD_GATEWAY).end('filtered');
        },
      });

      await listen();

      // When
      const sut = await fetch(`${origin}/invalid`);

      // Then
      expect(sut.status).toBe(HttpStatus.BAD_GATEWAY);
      expect(await sut.text()).toBe('filtered');
    });

    it('refuses a write() after the end without an error nobody handles', async () => {
      // Given
      const seen: unknown[] = [];

      await answerWith((response, request) => {
        if (request.url.endsWith('?heard')) {
          response.on('error', (error) => seen.push(String(error)));
        }

        response.end('x');

        const isTaken = response.write('y', (error) => seen.push(error instanceof Error));

        seen.push(isTaken);
      });

      // When
      const unheard = await fetch(`${origin}/stream`);

      const logged = errors.mock.calls.length;

      await fetch(`${origin}/stream?heard`);

      // Then
      expect(await unheard.text()).toBe('x');
      expect(logged).toBe(1);
      expect(errors).toHaveBeenCalledTimes(1);

      expect(seen).toEqual([true, false, expect.stringContaining('already sent'), true, false]);
    });

    it('tells libraries the state they ask for', async () => {
      // Given
      const seen: unknown[] = [];

      const collect = (response: BunHttpResponse): void => {
        const { writable, writableEnded, writableLength, writableNeedDrain, _header } = response;

        seen.push([writable, writableEnded, writableLength, writableNeedDrain, _header]);
      };

      await answerWith((response) => {
        collect(response);
        response.cork();

        // oxlint-disable-next-line no-underscore-dangle -- express-session calls it
        response._implicitHeader();
        collect(response);
        response.write('abc');
        response.cork();
        response.write(Buffer.alloc(partSize));
        collect(response);
        response.uncork();
        response.end();
        collect(response);
        seen.push(response.socket.readable, response.socket.writable);
      });

      // When
      await fetch(`${origin}/stream`);

      // Then
      expect(seen).toEqual([
        [true, false, 0, false, false],
        [true, false, 0, false, true],
        [true, false, partSize, true, true],
        [false, true, partSize, false, true],
        true,
        true,
      ]);
    });

    // Not after a pause: a timer or the network may take long
    it.each([
      [
        'in one go',
        (end: () => void): void => {
          end();
        },
      ],
      [
        'a tick later',
        (end: () => void): void => {
          process.nextTick(end);
        },
      ],
      [
        'after a promise',
        (end: () => void): void => {
          queueMicrotask(end);
        },
      ],
    ])('tells the length of an answer whose last part comes %s', async (_when, wait) => {
      // Given: a writer that uses its bytes again
      await answerWith((response) => {
        const bytes = Buffer.from('first ');

        response.setHeader('content-type', 'text/plain');

        response.write(bytes, () => {
          bytes.fill('x');
        });

        wait(() => {
          response.end('last');
        });
      });

      // When
      const sut = await fetch(`${origin}/stream`);

      // Then
      expect(sut.headers.get('content-length')).toBe('10');
      expect(sut.headers.get('content-type')).toBe('text/plain');
      expect(await sut.text()).toBe('first last');
    });

    it('tells the length of a small body that goes through a transform', async () => {
      // Given
      const text = 'some text';

      await answerWith((response) => {
        response.setHeader('content-type', 'text/plain');
        response.setHeader('content-encoding', 'gzip');
        Readable.from([text]).pipe(createGzip()).pipe(response);
      });

      // When
      const sut = await fetch(`${origin}/stream`, { decompress: false });
      const bytes = Buffer.from(await sut.arrayBuffer());

      // Then
      expect(sut.headers.get('content-length')).toBe(String(bytes.length));
      expect(new TextDecoder().decode(Bun.gunzipSync(bytes))).toBe(text);
    });

    it.each([
      ['json()', (response: BunHttpResponse): unknown => response.json({ late: true })],
      ['send()', (response: BunHttpResponse): unknown => response.status(204).send('late')],
    ])('keeps the headers it has begun with when %s comes too late', async (_name, answer) => {
      // Given
      const refused = jest.fn();

      await answerWith((response) => {
        response.setHeader('content-type', 'text/html');
        response.write('<p>');

        try {
          answer(response);
        } catch (error) {
          refused(Object(error).code);
        }

        response.end('</p>');
      });

      // When
      const sut = await fetch(`${origin}/stream`);

      // Then
      expect(refused).toHaveBeenCalledWith('ERR_HTTP_HEADERS_SENT');
      expect([sut.status, sut.headers.get('content-type')]).toEqual([HttpStatus.OK, 'text/html']);
      expect(await sut.text()).toBe('<p></p>');
    });

    it('gives parts without a type none', async () => {
      // Given
      await answerWith((response) => {
        response.write('first ');
        response.end('last');
      });

      // When
      const sut = await fetch(`${origin}/stream`);

      // Then
      expect(sut.headers.get('content-type')).toBeNull();
      expect(await sut.text()).toBe('first last');
    });

    it('sends a small first part while the rest is not there', async () => {
      // Given
      const rest = Promise.withResolvers<void>();

      await answerWith(async (response) => {
        const bytes = Buffer.from('first');

        response.write(bytes, () => {
          bytes.fill('x');
        });

        await rest.promise;
        response.end('last');
      });

      // When
      const sut = await fetch(`${origin}/stream`);
      const reader = sut.body?.pipeThrough(new TextDecoderStream()).getReader();
      const first = await reader?.read();

      rest.resolve();

      const last = await reader?.read();

      // Then
      expect([first?.value, last?.value]).toEqual(['first', 'last']);
    });

    it('sends small parts in order before a large one', async () => {
      // Given
      const large = 'b'.repeat(partSize);

      await answerWith((response) => {
        response.write('a');
        response.write('a');
        response.write(large);
        response.end('c');
      });

      // When
      const sut = await fetch(`${origin}/stream`);

      // Then
      expect(await sut.text()).toBe(`aa${large}c`);
    });

    it('does not make half an answer look whole when it is cut in the same go', async () => {
      // Given
      await answerWith((response) => {
        response.write('first');
        response.destroy();
      });

      // When
      const text = fetch(`${origin}/stream`).then((sut) => sut.text());

      // Then
      await expect(text).rejects.toThrow(/socket|closed|connection/i);
    });

    it('ends a stream once, and answers a status without a body with none', async () => {
      // Given
      await answerWith((response) => {
        response.status(HttpStatus.NO_CONTENT).write('dropped');
        response.end('dropped too').end();
      });

      // When
      const sut = await fetch(`${origin}/stream`);

      // Then
      expect(sut.status).toBe(HttpStatus.NO_CONTENT);
      expect(await sut.text()).toBe('');
    });
  });

  describe('events', () => {
    it.each([
      ['a whole answer', (response: BunHttpResponse): unknown => response.json({})],
      [
        'an answer in parts',
        (response: BunHttpResponse): unknown => {
          response.write('a');

          return response.end('b');
        },
      ],
    ])('emits "finish" and then "close" after %s', async (_kind, reply) => {
      // Given
      const seen: string[] = [];
      const isClosed = Promise.withResolvers<void>();

      await answerWith((response) => {
        response.once('finish', () => seen.push(`finish ${response.writableFinished}`));

        response.prependListener('close', () => {
          seen.push('close');
          isClosed.resolve();
        });

        reply(response);
        response.end(() => seen.push('end'));
      });

      // When
      await fetch(`${origin}/stream`);
      await isClosed.promise;

      // Then
      expect(seen).toEqual(['finish true', 'end', 'close']);
    });

    it.each([
      ['before the answer', (): void => undefined],
      [
        'in the middle of it',
        (response: BunHttpResponse): void => {
          response.write('part');
        },
      ],
    ])('fails finished() when the client leaves %s', async (_when, begin) => {
      // Given
      const started = Promise.withResolvers<void>();
      const ended = Promise.withResolvers<unknown>();

      await answerWith((response) => {
        finished(response, (error) => {
          ended.resolve(error?.code);
        });

        begin(response);
        started.resolve();
      });

      const client = connect(readPort(), Loopback.host);

      client.write('GET /stream HTTP/1.1\r\nHost: x\r\n\r\n');
      await started.promise;

      // When
      client.destroy();

      // Then
      expect(await ended.promise).toBe('ERR_STREAM_PREMATURE_CLOSE');
    });

    it('cuts a client that reads no more after the last part', async () => {
      // Given
      const isClosed = Promise.withResolvers<boolean>();
      const limit = jest.spyOn(TimeLimits.prototype, 'download', 'get').mockReturnValue(1);

      await answerWith((response) => {
        response.once('close', () => {
          isClosed.resolve(response.writableFinished);
        });

        response.write('first');
        response.end(Buffer.alloc(2 ** 25));
      });

      const client = connect(readPort(), Loopback.host);

      client.write('GET /stream HTTP/1.1\r\nHost: x\r\n\r\n');
      await once(client, 'readable');

      // When: nothing is read, and Bun looks at the time every few seconds

      // Then
      expect(await isClosed.promise).toBe(false);
      limit.mockRestore();
      client.destroy();
    }, 20_000);

    it.each([
      ['whole', "res.send('ok');"],
      ['in parts', "res.write('a'); res.end('b');"],
    ])('tells of its close also when a listener of "finish" throws, sent %s', (_how, answer) => {
      // Given: a process of its own, as the test runner takes such an error for its own
      const script = `
        import { TestingRequest } from '${import.meta.dir}/../src/testing/testing-request.ts';

        process.on('uncaughtException', ({ message }) => console.log(message));

        const { res } = TestingRequest.create();

        res.on('finish', () => { throw new RangeError('uncaught'); });
        res.on('close', () => console.log('closed'));
        res.takeResult().then((answer) => answer.text());
        ${answer}
      `;

      // When
      const { stdout } = Bun.spawnSync([process.execPath, '-e', script]);

      // Then
      expect(stdout.toString().trim().split('\n').toSorted()).toEqual(['closed', 'uncaught']);
    });

    it('goes on after a callback of write() that throws', () => {
      // Given: a process of its own, as the test runner takes such an error for its own
      const script = `
        import { ResponseBody } from '${import.meta.dir}/../src/adapters/response-body.ts';

        process.on('uncaughtException', ({ message }) => console.log(message));

        const sent = Promise.withResolvers();
        const body = new ResponseBody(sent.resolve);

        body.write('first', () => { throw new RangeError('uncaught'); });
        setTimeout(() => body.end('last'), 20);
        console.log(await new Response(await sent.promise).text());
      `;

      // When
      const { stdout } = Bun.spawnSync([process.execPath, '-e', script]);

      // Then
      expect(stdout.toString().trim().split('\n').toSorted()).toEqual(['firstlast', 'uncaught']);
    });

    it('fails the callback of a write() that waits when the client leaves', async () => {
      // Given
      const ended = Promise.withResolvers<unknown>();
      const part = Buffer.alloc(2 ** 20);

      await answerWith((response) => {
        const writeNext = (error?: Error | null): void => {
          if (error) ended.resolve(error);
          else response.write(part, writeNext);
        };

        writeNext();
      });

      const client = connect(readPort(), Loopback.host);

      client.write('GET /stream HTTP/1.1\r\nHost: x\r\n\r\n');
      await once(client, 'readable');

      // When
      client.destroy();

      // Then
      expect(await ended.promise).toBeInstanceOf(Error);
    });

    it('tells finished() that comes after the client has left', async () => {
      // Given
      const isClosed = Promise.withResolvers<BunHttpResponse>();

      await answerWith((response) => {
        response.once('close', () => {
          isClosed.resolve(response);
        });

        response.write('part');
      });

      const client = connect(readPort(), Loopback.host);

      client.write('GET /stream HTTP/1.1\r\nHost: x\r\n\r\n');
      client.once('data', () => client.destroy());

      const response = await isClosed.promise;

      // When
      const sut = new Promise((resolve) => {
        finished(response, resolve);
      });

      // Then
      expect(await sut).toHaveProperty('code', 'ERR_STREAM_PREMATURE_CLOSE');
    });

    it('tells a listener that comes after the answer', async () => {
      // Given
      const isFinished = Promise.withResolvers<void>();

      await answerWith((response) => {
        response.send('x').on('finish', isFinished.resolve);
      });

      // When
      await fetch(`${origin}/stream`);

      // Then
      await expect(isFinished.promise).resolves.toBeUndefined();
    });

    it.each([
      ['before the answer', (): void => undefined],
      [
        'in the middle of it',
        (response: BunHttpResponse): void => {
          response.write('part');
        },
      ],
    ])('emits "close" without "finish" when the client leaves %s', async (_when, begin) => {
      // Given
      const started = Promise.withResolvers<void>();
      const ended = Promise.withResolvers<unknown>();
      const onFinish = jest.fn();

      await answerWith((response) => {
        response.on('finish', onFinish);

        response.socket.on('error', () => undefined).addListener('close', () => undefined);

        response.prependOnceListener('close', () => {
          ended.resolve([response.destroyed, response.writable, response.socket.destroyed]);
        });

        begin(response);
        started.resolve();
      });

      const client = connect(readPort(), Loopback.host);

      client.write('GET /stream HTTP/1.1\r\nHost: x\r\n\r\n');
      await started.promise;

      // When
      client.destroy();

      // Then
      expect(await ended.promise).toEqual([true, true, true]);
      expect(onFinish).not.toHaveBeenCalled();
    });

    it.each([
      ['no other listener', (): unknown => undefined],
      [
        'one for "close" that came late',
        (response: BunHttpResponse): unknown => response.on('close', () => undefined),
      ],
    ])(
      'emits no "finish" for a client that left before the answer, with %s',
      async (_case, add) => {
        // Given
        const started = Promise.withResolvers<void>();
        const answered = Promise.withResolvers<BunHttpResponse>();
        const onFinish = jest.fn();

        await answerWith((response, request) => {
          response.on('finish', onFinish);

          request.webRequest.signal.addEventListener('abort', () => {
            add(response);
            response.send('nobody reads it');
            answered.resolve(response);
          });

          started.resolve();
        });

        const client = connect(readPort(), Loopback.host);

        client.write('GET /stream HTTP/1.1\r\nHost: x\r\n\r\n');
        await started.promise;

        // When
        client.destroy();

        const response = await answered.promise;

        await Bun.sleep(1);

        // Then
        expect(response.destroyed).toBe(true);
        expect(onFinish).not.toHaveBeenCalled();
      },
    );

    it('closes a stream that begins after the client has left', async () => {
      // Given
      const started = Promise.withResolvers<void>();
      const ended = Promise.withResolvers<unknown>();

      await answerWith((response, request) => {
        request.webRequest.signal.addEventListener('abort', () => {
          response.on('close', () => {
            ended.resolve(response.writableFinished);
          });

          response.write('nobody reads it');
        });

        started.resolve();
      });

      const client = connect(readPort(), Loopback.host);

      client.write('GET /stream HTTP/1.1\r\nHost: x\r\n\r\n');
      await started.promise;

      // When
      client.destroy();

      // Then
      expect(await ended.promise).toBe(false);
    });
  });

  it.each<[string, (response: BunHttpResponse, part: string | Buffer) => void]>([
    [
      'write()',
      (response, part): void => {
        response.write(part);
        response.end();
      },
    ],
    [
      'end()',
      (response, part): void => {
        response.write('a');
        response.end(part);
      },
    ],
  ])(
    'sends a large part of %s whole to a client that reads, whatever the time limit',
    async (_name, send) => {
      // Given: it takes several times longer than the limit
      const size = 24 * 2 ** 20;

      await answerWith((response) => {
        response.setTimeout(400);
        send(response, 'z'.repeat(size));
      });

      const client = connect(readPort(), Loopback.host);
      let received = 0;

      client.on('data', ({ length }) => {
        received += length;
        client.pause();
        setTimeout(() => client.resume(), length / 12_000);
      });

      // When
      client.write('GET /stream HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n');

      await new Promise((resolve) => {
        client.on('error', () => undefined).on('close', resolve);
      });

      // Then
      expect(received).toBeGreaterThan(size);
    },
    20_000,
  );

  describe('a source piped into it', () => {
    it('sends all of it, also when that starts in a later callback', async () => {
      // Given
      const parts = Array.from({ length: 100 }, (_item, index) => Buffer.alloc(partSize, index));

      await answerWith((response) => {
        setTimeout(() => Readable.from(parts).pipe(response), 1);
      });

      // When
      const sut = await fetch(`${origin}/stream`);

      // Then
      expect(Buffer.concat(parts).equals(Buffer.from(await sut.arrayBuffer()))).toBe(true);
    });

    it('cuts the connection when the source fails, so half of it is no whole answer', async () => {
      // Given
      const failure = Promise.withResolvers<unknown>();

      await answerWith((response) => {
        pipeline(Readable.from(failAfterFirst()), response, failure.resolve);
      });

      // When
      const sut = await RawHttp.send(readPort(), 'GET /stream HTTP/1.1\r\nHost: x');

      // Then: a whole one ends with an empty chunk
      expect(sut).toContain('first');
      expect(sut).not.toMatch(/\r\n0\r\n\r\n$/);
      expect(await failure.promise).toBeInstanceOf(RangeError);
    });

    it('waits for a client that does not read', async () => {
      // Given
      let sent = 0;
      const isClosed = Promise.withResolvers<void>();

      const source = new Readable({
        read(): void {
          sent += 1;
          this.push(Buffer.alloc(partSize));
        },
        destroy: (_error, callback): void => {
          callback(null);
          isClosed.resolve();
        },
      });

      await answerWith((response) => {
        pipeline(source, response, () => undefined);
      });

      const client = connect(readPort(), Loopback.host);

      client.pause();
      client.write('GET /stream HTTP/1.1\r\nHost: x\r\n\r\n');

      // When
      await wait(200);

      const early = sent;

      await wait(200);

      // Then
      expect(early).toBeGreaterThan(0);
      expect(sent).toBe(early);

      client.destroy();
      await isClosed.promise;
    });
  });

  describe('destroy()', () => {
    it.each<[string, (response: BunHttpResponse, incoming: BunHttpRequest) => unknown]>([
      ['at once', (response): unknown => response.destroy()],
      ['through the request', (_response, incoming): unknown => incoming.destroy()],
      ['through the socket', ({ socket }): unknown => socket.destroy()],
      [
        'after other work',
        (response): void => {
          Bun.sleepSync(20);
          response.destroy();
        },
      ],
      [
        'soon after',
        (response): void => {
          process.nextTick(() => response.destroy());
        },
      ],
      [
        'by a filter that fails',
        (): never => {
          throw new RangeError('after the end');
        },
      ],
    ])('leaves an answer whole that was ended before, %s', async (_how, destroy) => {
      // Given
      app.useGlobalFilters({
        catch: (_error: unknown, host: ArgumentsHost): void => {
          host.switchToHttp().getResponse<BunHttpResponse>().status(500).json({});
        },
      });

      app.use('/stream', (incoming: BunHttpRequest, response: BunHttpResponse) => {
        response.write('a'.repeat(1000));
        response.write('b');
        response.end('END');

        return destroy(response, incoming);
      });

      await listen();

      // When
      const sut = await fetch(`${origin}/stream`);

      // Then
      expect(await sut.text()).toBe(`${'a'.repeat(1000)}bEND`);
    });

    it.each<[string, string, (request: BunHttpRequest) => unknown]>([
      ['the response', 'none', (request): unknown => request.res.destroy()],
      ['the request', 'another', (request): unknown => request.destroy()],
      ['the socket', 'none', (request): unknown => request.socket.destroy()],
    ])('tells of the end outside of the context of who destroys %s', async (_what, own, cut) => {
      // Given
      const context = new AsyncLocalStorage<string>();
      const arrival = Promise.withResolvers<BunHttpRequest>();
      const stores: Record<string, string> = {};

      const note = (name: string) => (): void => {
        stores[name] = context.getStore() ?? 'none';
      };

      await answerWith((response, request) => {
        response.on('close', note('response'));
        request.socket.on('close', note('socket'));
        request.on('close', note('request'));
        response.write('part');
        arrival.resolve(request);
      });

      const answer = fetch(`${origin}/stream`).then(
        (response) => response.text(),
        () => 'cut',
      );

      const request = await arrival.promise;

      await wait(20);

      // When
      context.run('another', () => {
        cut(request);
      });

      // Then: "close" of the request itself comes from who destroys it, as on Node
      expect(await answer.catch(() => 'cut')).toBe('cut');
      expect(stores).toEqual({ response: 'none', socket: 'none', request: own });
    });

    it.each<[string, (response: BunHttpResponse) => void]>([
      ['before its first part', (): void => undefined],
      [
        'after its end',
        (response): void => {
          response.write(Buffer.alloc(2 ** 25));
          response.end('END');
        },
      ],
    ])(
      'tells of the end outside of the context of who destroys an answer %s',
      async (_when, begin) => {
        // Given
        const context = new AsyncLocalStorage<string>();
        const arrival = Promise.withResolvers<BunHttpResponse>();
        const isClosed = Promise.withResolvers<unknown>();

        await answerWith((response) => {
          response.on('close', () => {
            isClosed.resolve(context.getStore() ?? 'none');
          });

          begin(response);
          arrival.resolve(response);
        });

        const client = connect(readPort(), Loopback.host).pause();

        client.on('error', () => undefined).write('GET /stream HTTP/1.1\r\nHost: x\r\n\r\n');

        const response = await arrival.promise;

        await wait(20);

        // When
        context.run('another', () => response.destroy());

        const store = await isClosed.promise;

        client.destroy();

        // Then
        expect(store).toBe('none');
      },
    );

    it('leaves a request without a server in its own context', async () => {
      // Given: created within a request, as serverless wrappers do
      const context = new AsyncLocalStorage<string>();
      const isClosed = Promise.withResolvers<unknown>();

      app = await context.run('the first', () =>
        NestFactory.create<NestBunApplication>(RepliesModule, new BunAdapter(), { logger: false }),
      );

      app.use('/stream', (_request: BunHttpRequest, response: BunHttpResponse) => {
        response.on('close', () => {
          isClosed.resolve(context.getStore());
        });

        response.write('part');
        context.run('its own', () => response.destroy());
      });

      await app.init();

      // When
      await context.run('the second', async () => app.inject('/stream').catch(() => undefined));

      // Then: as with inject() of NodeAdapter
      expect(await isClosed.promise).toBe('its own');
    });

    it('closes the socket as well when both are destroyed after the end', async () => {
      // Given
      const states: unknown[] = [];
      const isClosed = Promise.withResolvers<void>();

      await answerWith((response, request) => {
        request.socket.on('close', isClosed.resolve);
        response.write('a');
        response.end('b');
        response.destroy();
        states.push(response.destroyed, request.socket.destroyed);
        request.socket.destroy();
        states.push(request.socket.destroyed);
      });

      // When
      const sut = await fetch(`${origin}/stream`);

      // Then
      expect(await sut.text()).toBe('ab');
      await isClosed.promise;
      expect(states).toEqual([true, false, true]);
    });

    it('closes the socket when the limit cuts an answer that a listener destroys as well', async () => {
      // Given
      const isClosed = Promise.withResolvers<void>();

      await answerWith((response, request) => {
        response.on('close', () => response.destroy());
        request.socket.on('close', isClosed.resolve);
        response.setTimeout(100);
        response.write(Buffer.alloc(2 ** 25));
        response.end('END');
      });

      const client = connect(readPort(), Loopback.host).pause();

      client.on('error', () => undefined);

      // When
      client.write('GET /stream HTTP/1.1\r\nHost: x\r\n\r\n');

      const outcome = await Promise.race([isClosed.promise, wait(2000, 'never')]);

      client.destroy();

      // Then
      expect(outcome).toBeUndefined();
    });

    it('keeps the connection of a HEAD request whose answer was destroyed', async () => {
      // Given
      await answerWith((response) => {
        response.write('a');
        response.destroy();
      });

      const client = connect(readPort(), Loopback.host);
      let received = '';

      client.on('data', (part: Buffer) => (received += part.toString()));
      client.write('HEAD /stream HTTP/1.1\r\nHost: x\r\n\r\n');

      // When: longer than the limit of a connection that was cut
      await Bun.sleep(6000);
      client.write('HEAD /stream HTTP/1.1\r\nHost: x\r\n\r\n');

      const deadline = performance.now() + 3000;

      while (!client.closed && received.split('HTTP/1.1 500').length < 3) {
        if (performance.now() > deadline) break;

        // oxlint-disable-next-line no-await-in-loop -- looks again after a pause
        await Bun.sleep(5);
      }

      client.destroy();

      // Then
      expect(received.match(/HTTP\/1.1 500/g)).toHaveLength(2);
    }, 15_000);

    it('lets no client hold the connection of an answer that was destroyed', async () => {
      // Given
      app = await NestFactory.create<NestBunApplication>(
        RepliesModule,
        new BunAdapter({ idleTimeout: 0 }),
        { logger: false },
      );

      await answerWith((response) => {
        response.write(Buffer.alloc(2 ** 25));
        response.end('END');
        response.destroy();
      });

      const client = connect(readPort(), Loopback.host).pause();
      let closedAt = Infinity;

      client.on('error', () => undefined).write('GET /stream HTTP/1.1\r\nHost: x\r\n\r\n');

      // When: Bun looks for such connections every few seconds
      await Bun.sleep(9000);

      const startedAt = performance.now();

      client.on('close', () => (closedAt = performance.now())).resume();
      await Bun.sleep(500);

      // Then
      expect(closedAt - startedAt).toBeLessThan(500);
    }, 15_000);

    it.each<[string, ((response: BunHttpResponse) => void) | undefined]>([
      ['by its time limit', undefined],
      ['by the callback of its time limit', (response): void => void response.destroy()],
    ])('still cuts %s an ended answer whose client reads nothing', async (_how, cut) => {
      // Given
      const isClosed = Promise.withResolvers<boolean>();

      await answerWith((response) => {
        response.on('close', () => {
          isClosed.resolve(response.writableFinished);
        });

        response.setTimeout(
          100,
          cut &&
            ((): void => {
              cut(response);
            }),
        );

        response.write(Buffer.alloc(2 ** 25));
        response.end('END');
      });

      const client = connect(readPort(), Loopback.host).pause();

      client.on('error', () => undefined);

      // When
      client.write('GET /stream HTTP/1.1\r\nHost: x\r\n\r\n');

      // Then
      expect(await isClosed.promise).toBe(false);
      client.destroy();
    });

    it.each([
      ['before the answer', (): void => undefined],
      [
        'in the middle of it',
        (response: BunHttpResponse): void => {
          response.write('part');
        },
      ],
    ])('cuts the connection %s', async (_when, begin) => {
      // Given
      await answerWith((response) => {
        begin(response);
        setTimeout(() => response.destroy(new RangeError('given up')), 5);
      });

      // When
      const sut = await RawHttp.send(readPort(), 'GET /stream HTTP/1.1\r\nHost: x');

      // Then
      expect(sut).not.toMatch(/\r\n0\r\n\r\n$/);
      expect(sut).not.toContain('Content-Length');
    });

    it('takes headers and an answer after it, which nobody gets', async () => {
      // Given
      const seen: unknown[] = [];

      await answerWith((response) => {
        response.setHeader('X-Early', '1').destroy();
        seen.push(response.headersSent, response.destroyed, response.getHeader('X-Early'));
        response.setHeader('X-Late', '1').json({ late: true });
        response.send('again').end();
        seen.push(response.getHeader('X-Late'));
      });

      // When
      const sut = await RawHttp.send(readPort(), 'GET /stream HTTP/1.1\r\nHost: x');

      // Then
      expect(seen).toEqual([false, true, '1', '1']);
      expect(sut).not.toContain('late');
    });

    it('leaves an answer that is out alone', async () => {
      // Given
      await answerWith((response) => {
        response.end('x').destroy();
      });

      // When
      const sut = await fetch(`${origin}/stream`);

      // Then
      expect(await sut.text()).toBe('x');
    });

    it('cuts an answer whose handler fails after the first part', async () => {
      // Given
      await listen();

      // When
      const sut = await RawHttp.send(readPort(), 'GET /broken HTTP/1.1\r\nHost: x');

      // Then
      expect(sut).not.toMatch(/\r\n0\r\n\r\n$/);
      expect(sut).not.toContain('Content-Length');
    });
  });

  describe('replaced methods', () => {
    it('sends every reply through an end() that middleware replaced', async () => {
      // Given: as express-session does, which saves the session first
      app.use((_request: unknown, response: BunHttpResponse, next: NextFunction) => {
        const end = response.end.bind(response);

        response.end = (body): BunHttpResponse => {
          response.setHeader('x-ended', 'yes');
          setTimeout(() => end(body), 1);

          return response;
        };

        next();
      });

      await listen();

      // When / Then
      expect(await readEnded('/json')).toEqual([
        'yes',
        'application/json; charset=utf-8',
        '{"name":"x"}',
      ]);

      expect(await readEnded('/sent')).toEqual(['yes', 'text/html; charset=utf-8', '<p>']);
      expect(await readEnded('/empty')).toEqual(['yes', null, '']);
      expect((await readEnded('/none'))[0]).toBe('yes');
    });

    it.each(['/json', '/empty', '/stream'])(
      'calls a replaced writeHead() once before the head of %s leaves',
      async (path) => {
        // Given: as on-headers does
        app.use((_request: unknown, response: BunHttpResponse, next: NextFunction) => {
          const writeHead = response.writeHead.bind(response);

          response.writeHead = (...args): BunHttpResponse => {
            response.appendHeader('x-late', String(response.getHeader('content-type')));

            return writeHead(...args);
          };

          next();
        });

        await answerWith((response) => {
          response.type('text').write('a');
          response.end();
        });

        const types: Record<string, string> = {
          '/json': 'application/json; charset=utf-8',
          '/empty': 'undefined',
          '/stream': 'text/plain; charset=utf-8',
        };

        // When
        const sut = await fetch(`${origin}${path}`);

        // Then
        expect(sut.headers.get('x-late')).toBe(types[path] ?? '');
      },
    );

    it('answers 500 when a replaced end() fails', async () => {
      // Given
      app.use((_request: unknown, response: BunHttpResponse, next: NextFunction) => {
        response.end = (): never => {
          throw new RangeError('broken library');
        };

        next();
      });

      await listen();

      // When
      const sut = await fetch(`${origin}/json`);

      // Then
      expect(sut.status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    });
  });

  it('keeps a quiet stream open for longer than an idle connection', async () => {
    // Given
    await answerWith((response) => {
      response.write('a');
      setTimeout(() => response.end('b'), 12_000);
    });

    // When
    const sut = await fetch(`${origin}/stream`);

    // Then
    expect(await sut.text()).toBe('ab');
  }, 20_000);
});
