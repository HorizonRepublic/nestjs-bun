import { AsyncLocalStorage } from 'node:async_hooks';
import { createReadStream } from 'node:fs';
import type { ReadStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';

import { Module, StreamableFile } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import type { BunHttpRequest, BunHttpResponse, NestBunApplication } from '../src/index.ts';
import { BunAdapter } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';

@Module({})
class EmptyModule {}

const readWhole = (source: Readable, begin: () => void): Promise<number> => {
  let seen = 0;

  return new Promise((resolve) => {
    source.on('data', (part: Buffer) => (seen += part.length));

    source.on('end', () => {
      resolve(seen);
    });

    begin();
  });
};

describe('A stream of the application that is an answer', () => {
  let app: NestBunApplication;

  const answerWith = async (act: (response: BunHttpResponse) => void): Promise<string> => {
    app.use('/stream', (_request: BunHttpRequest, response: BunHttpResponse) => {
      act(response);
    });

    await app.listen(0, Loopback.host);

    return `${await app.getUrl()}/stream`;
  };

  beforeEach(async () => {
    app = await NestFactory.create<NestBunApplication>(EmptyModule, new BunAdapter(), {
      logger: false,
    });
  });

  afterEach(async () => {
    await app.close();
  });

  it.each<[string, (source: ReadStream) => void]>([
    [
      'push',
      (source): void => {
        const push = source.push.bind(source);

        source.push = (part): boolean => push(part === null ? null : 'masked');
      },
    ],
    [
      '_read',
      (source): void => {
        Object.assign(source, {
          _read: (): void => {
            source.push('masked');
            source.push(null);
          },
        });
      },
    ],
    [
      'emit',
      (source): void => {
        const emit = source.emit.bind(source);

        source.emit = (event: string, ...values: unknown[]): boolean =>
          Reflect.apply(emit, undefined, [event, ...(event === 'data' ? ['masked'] : values)]);
      },
    ],
  ])('goes out as its own %s() gives it', async (_name, replace) => {
    // Given
    const url = await answerWith((response) => {
      const source = createReadStream(import.meta.path);

      replace(source);
      response.send(source);
    });

    // When
    const sut = await fetch(url);

    // Then
    expect(await sut.text()).toBe('masked');
  });

  describe.each([0, 13, 200_000, 5_000_000])(
    'of a file of %d bytes that somebody else reads too',
    (size) => {
      const path = join(tmpdir(), `borrowed-${Bun.randomUUIDv7()}`);
      const bytes = Buffer.from(Array.from({ length: size }, (_item, index) => index % 251));

      beforeAll(async () => {
        await Bun.write(path, bytes);
      });

      afterAll(async () => {
        await rm(path);
      });

      it.each<[string, (source: ReadStream) => Promise<unknown>]>([
        ['on("data")', (source): Promise<unknown> => readWhole(source, () => undefined)],
        [
          'on("data") and resume()',
          (source): Promise<unknown> => readWhole(source, () => source.resume()),
        ],
        [
          'pipe()',
          (source): Promise<unknown> => {
            const other = new PassThrough();

            return readWhole(other, () => source.pipe(other));
          },
        ],
        [
          'pipe() in the next tick',
          (source): Promise<unknown> => {
            const other = new PassThrough();

            return readWhole(other, () => {
              process.nextTick(() => source.pipe(other));
            });
          },
        ],
        [
          'on("readable")',
          async (source): Promise<unknown> => {
            let seen = 0;

            for await (const part of source) seen += Buffer.from(part).length;

            return seen;
          },
        ],
        [
          'resume()',
          (source): Promise<unknown> => {
            source.resume();

            return Promise.resolve(size);
          },
        ],
      ])('goes out whole, with %s after send()', async (_how, share) => {
        // Given
        const others: Promise<unknown>[] = [];

        const url = await answerWith((response) => {
          const source = createReadStream(path);

          response.send(source);
          others.push(share(source));
        });

        // When
        const answers = await Promise.all(
          Array.from({ length: 20 }, async () => (await fetch(url)).bytes()),
        );

        // Then
        expect(answers.every((answer) => bytes.equals(answer))).toBe(true);
        expect(new Set(await Promise.all(others))).toEqual(new Set([size]));
      });
    },
  );

  it.each<[string, (source: ReadStream) => void]>([
    [
      'a method replaced',
      (source): void => {
        const push = source.push.bind(source);

        source.push = (part): boolean => push(part === null ? null : 'masked');
      },
    ],
    [
      'a listener',
      (source): void => {
        source.on('end', () => undefined);
      },
    ],
  ])('goes out as it gives it, with %s right after send()', async (what, change) => {
    // Given
    const text = await Bun.file(import.meta.path).text();

    const url = await answerWith((response) => {
      const source = createReadStream(import.meta.path);

      response.send(source);
      change(source);
    });

    // When
    const sut = await (await fetch(url)).text();

    // Then
    expect(sut).toBe(what === 'a listener' ? text : 'masked');
  });

  it('goes out in the encoding that is set right after send()', async () => {
    // Given
    const url = await answerWith((response) => {
      const source = createReadStream(import.meta.path);

      response.send(source);
      source.setEncoding('hex');
    });

    // When
    const sut = await fetch(url);

    // Then
    const bytes = await Bun.file(import.meta.path).bytes();

    expect(await sut.text()).toBe(bytes.toHex());
  });

  it.each<[string, (source: ReadStream) => void, (text: string) => string]>([
    [
      'bytes put in front',
      (source): void => {
        source.unshift(Buffer.from('first '));
      },
      (text): string => `first ${text}`,
    ],
    [
      'another position',
      (source): void => {
        Object.assign(source, { pos: 7 });
      },
      (text): string => text.slice(7),
    ],
  ])('goes out with %s right after send()', async (_what, change, describeText) => {
    // Given
    const url = await answerWith((response) => {
      const source = createReadStream(import.meta.path);

      response.send(source);
      change(source);
    });

    // When
    const sut = await (await fetch(url)).text();

    // Then
    expect(sut).toBe(describeText(await Bun.file(import.meta.path).text()));
  });

  it('goes out from the position it was moved to', async () => {
    // Given
    const url = await answerWith((response) => {
      const source = createReadStream(import.meta.path);

      Object.assign(source, { pos: 7 });
      response.send(source);
    });

    // When
    const sut = await fetch(url);

    // Then
    expect(await sut.text()).toBe((await Bun.file(import.meta.path).text()).slice(7));
  });

  it('is closed when one of its headers cannot be sent', async () => {
    // Given
    const source = createReadStream(import.meta.path);
    const file = new StreamableFile(source, { disposition: 'attachment; filename="\u0444.txt"' });

    const url = await answerWith((response) => {
      new BunAdapter().reply(response, file);
    });

    // When
    const { status } = await fetch(url);

    // Then
    expect(status).toBe(500);
    expect(source.destroyed).toBe(true);
  });

  it('is closed when the status cannot be sent', async () => {
    // Given
    const source = createReadStream(import.meta.path);
    const url = await answerWith((response) => response.status(600).send(source));

    // When
    const { status } = await fetch(url);

    // Then
    expect(status).toBe(500);
    expect(source.destroyed).toBe(true);
  });

  it('cleans up in the context of its handler when the client leaves', async () => {
    // Given
    const context = new AsyncLocalStorage<string>();
    const isCleaned = Promise.withResolvers<unknown>();
    const parts = { asked: 0 };

    // oxlint-disable-next-line require-await -- Readable.from() takes both
    const generate = async function* generate(): AsyncGenerator<string> {
      try {
        for (;;) {
          // It waits here, as the client reads only once
          parts.asked++;
          yield 'x'.repeat(100_000);
        }
      } finally {
        isCleaned.resolve(context.getStore());
      }
    };

    const url = await answerWith((response) => {
      context.run('the tenant', () => {
        response.send(new StreamableFile(Readable.from(generate())).getStream());
      });
    });

    const { port, pathname } = new URL(url);
    const client = connect(Number(port), Loopback.host);

    client.write(`GET ${pathname} HTTP/1.1\r\nHost: x\r\n\r\n`);

    client.once('data', () => client.pause());

    // Until nothing more is asked of it
    let before = -1;

    while (parts.asked === 0 || parts.asked !== before) {
      before = parts.asked;

      // oxlint-disable-next-line no-await-in-loop -- looks again after a pause
      await Bun.sleep(20);
    }

    // When
    client.destroy();

    // Then
    expect(await isCleaned.promise).toBe('the tenant');
  });
});
