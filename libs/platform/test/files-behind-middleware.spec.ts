import { createReadStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Controller, Get, Module, Res, StreamableFile } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { StreamClosedError } from '../src/errors/stream-closed.error.ts';
import type { BunHttpRequest, BunHttpResponse, NestBunApplication } from '../src/index.ts';
import { BunAdapter } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';
import type { NextFunction } from '../src/types/route.ts';

interface Replaceable {
  readonly headersSent: boolean;
  readonly writableEnded: boolean;
  setHeader(name: string, value: string): unknown;
  writeHead(this: void, ...values: readonly unknown[]): unknown;
  write(this: void, ...values: readonly unknown[]): unknown;
  end(this: void, ...values: readonly unknown[]): unknown;
}

type Middleware = (request: BunHttpRequest, response: Replaceable, next: NextFunction) => void;

const path = join(tmpdir(), `behind-middleware-${process.pid}`);

// Above what leaves at once
const bytes = Uint8Array.from({ length: 300_000 }, (_, index) => index % 251);

@Controller()
class FilesController {
  @Get('file')
  public send(@Res() response: BunHttpResponse): void {
    response.sendFile(path);
  }

  @Get('stream')
  public stream(): StreamableFile {
    return new StreamableFile(createReadStream(path));
  }

  @Get('called')
  public sendAndTell(@Res() response: BunHttpResponse): void {
    response.sendFile(path, (error) => {
      sent.resolve(error);
    });
  }
}

@Module({ controllers: [FilesController] })
class FilesModule {}

const told: string[] = [];
let sent = Promise.withResolvers<unknown>();

// As "on-headers" does, for "morgan" and "response-time"
const addHeader: Middleware = (_request, response, next) => {
  const { writeHead } = response;

  response.writeHead = (...values): unknown => {
    response.setHeader('X-Time', '1');

    return Reflect.apply(writeHead, response, values);
  };

  next();
};

const replaceEnd =
  (wait: (end: () => void) => void): Middleware =>
  (_request, response, next) => {
    const { end } = response;

    response.end = (...values): unknown => {
      wait(() => {
        Reflect.apply(end, response, values);
      });

      return response;
    };

    next();
  };

const atOnce = (end: () => void): void => {
  end();
};

// As "express-session" does, until its store has the session
const later = (end: () => void): void => {
  setTimeout(end, 20);
};

const watchParts: Middleware = (_request, response, next) => {
  const { write } = response;

  response.write = (...values): unknown => {
    told.push('part');

    return Reflect.apply(write, response, values);
  };

  next();
};

const append: Middleware = (_request, response, next) => {
  const { end } = response;

  response.end = (): unknown => {
    response.write('more');

    return Reflect.apply(end, response, ['and more']);
  };

  next();
};

describe('A file behind middleware that has replaced methods of the response', () => {
  let app: NestBunApplication;

  beforeAll(async () => {
    await Bun.write(path, bytes);
  });

  afterAll(async () => {
    await rm(path);
  });

  beforeEach(async () => {
    told.length = 0;
    sent = Promise.withResolvers();

    app = await NestFactory.create<NestBunApplication>(FilesModule, new BunAdapter(), {
      logger: false,
    });
  });

  afterEach(async () => {
    await app.close();
  });

  const start = async (...middleware: readonly Middleware[]): Promise<string> => {
    for (const one of middleware) app.use(one);

    await app.listen(0, Loopback.host);

    return app.getUrl();
  };

  describe.each([
    ['writeHead()', [addHeader]],
    ['end()', [replaceEnd(atOnce)]],
    ['end(), which waits', [replaceEnd(later)]],
    ['both', [addHeader, replaceEnd(later)]],
  ])('%s', (_name, middleware) => {
    it.each(['file', 'stream'])('keeps its length and its ranges as a %s', async (route) => {
      // Given
      const origin = await start(...middleware);

      // When
      const whole = await fetch(`${origin}/${route}`);
      const part = await fetch(`${origin}/${route}`, { headers: { Range: 'bytes=1000-1999' } });
      const head = await fetch(`${origin}/${route}`, { method: 'HEAD' });

      // Then
      expect(whole.headers.get('content-length')).toBe(String(bytes.length));
      expect(await whole.bytes()).toEqual(bytes);
      expect([part.status, part.headers.get('content-length')]).toEqual([206, '1000']);
      expect(await part.bytes()).toEqual(bytes.slice(1000, 2000));
      expect(head.headers.get('content-length')).toBe(String(bytes.length));
      expect(whole.headers.get('x-time')).toBe(middleware.includes(addHeader) ? '1' : null);
    });
  });

  it('goes out in parts for who watches them', async () => {
    // Given
    const origin = await start(watchParts);

    // When
    const sut = await fetch(`${origin}/file`);

    // Then
    expect(await sut.bytes()).toEqual(bytes);
    expect(told.length).toBeGreaterThan(1);
  });

  it('is the whole answer, whatever such middleware adds at the end', async () => {
    // Given
    const origin = await start(append);

    // When
    const sut = await fetch(`${origin}/file`);

    // Then
    expect(await sut.bytes()).toEqual(bytes);
  });

  it('has sent its head once it waits, so that nobody answers twice', async () => {
    // Given
    const states: boolean[] = [];

    const look: Middleware = (_request, response, next) => {
      const { end } = response;

      response.end = (): unknown => {
        states.push(response.headersSent, response.writableEnded);

        return Reflect.apply(end, response, []);
      };

      next();
    };

    const origin = await start(look);

    // When
    await (await fetch(`${origin}/file`)).bytes();

    // Then
    expect(states).toEqual([true, false]);
  });

  it('still goes out when such middleware fails', async () => {
    // Given
    const origin = await start(
      replaceEnd(() => {
        throw new StreamClosedError();
      }),
    );

    // When
    const sut = await fetch(`${origin}/file`);

    // Then
    expect(await sut.bytes()).toEqual(bytes);
  });

  it('tells its callback that it was sent', async () => {
    // Given
    const origin = await start(replaceEnd(later));

    // When
    const sut = await fetch(`${origin}/called`);

    // Then
    expect(await sut.bytes()).toEqual(bytes);
    expect(await sent.promise).toBeUndefined();
  });
});
