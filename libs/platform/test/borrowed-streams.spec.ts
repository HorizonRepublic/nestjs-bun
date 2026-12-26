import { AsyncLocalStorage } from 'node:async_hooks';
import { createReadStream } from 'node:fs';
import type { ReadStream } from 'node:fs';
import { connect } from 'node:net';
import { Readable } from 'node:stream';

import { Module, StreamableFile } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import type { BunHttpRequest, BunHttpResponse, NestBunApplication } from '../src/index.ts';
import { BunAdapter } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';

@Module({})
class EmptyModule {}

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

  it.each([import.meta.path, process.execPath])(
    'goes out whole when somebody listens only after send(): %s',
    async (path) => {
      // Given
      const isEnded = Promise.withResolvers<number>();
      const { size } = Bun.file(path);

      const url = await answerWith((response) => {
        const source = createReadStream(path, { end: 2 ** 22 });
        let seen = 0;

        response.send(source);

        source
          .on('data', (part) => {
            seen += part.length;
          })
          .on('end', () => {
            isEnded.resolve(seen);
          });
      });

      // When
      const sent = (await (await fetch(url)).bytes()).length;

      // Then
      expect(sent).toBe(Math.min(size, 2 ** 22 + 1));
      expect(await isEnded.promise).toBe(sent);
    },
  );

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
