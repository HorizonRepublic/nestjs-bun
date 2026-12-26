import { Controller, Get, HttpCode, HttpException, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NodeAdapter } from '@nestjs/platform-node';

import { BunAdapter } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';

interface Replaced {
  statusCode: number;
  statusMessage?: string;
  end(this: void, ...values: readonly unknown[]): unknown;
  writeHead(this: void, ...values: readonly unknown[]): unknown;
}

type Middleware = (request: unknown, response: Replaced, next: () => void) => void;

const invalidStatus = 999;

@Controller()
class AnswersController {
  @Get('object')
  public giveObject(): object {
    return { a: 1 };
  }

  @Get('text')
  public giveText(): string {
    return 'text';
  }

  @Get('bytes')
  public giveBytes(): Buffer {
    return Buffer.from('bytes');
  }

  @Get('nothing')
  public giveNothing(): void {
    // Only the head goes out
  }

  @Get('error')
  public fail(): never {
    throw new HttpException('no', 418);
  }

  @Get('zero')
  public failWithZero(): never {
    throw new HttpException('no', 0);
  }

  @Get('invalid')
  @HttpCode(invalidStatus)
  public giveInvalidStatus(): string {
    return 'text';
  }

  @Get('passed-on')
  public passOnStatus(): never {
    throw new HttpException('blocked', invalidStatus);
  }
}

@Module({ controllers: [AnswersController] })
class AnswersModule {}

// As express-session does it: what comes after the first call is ignored
const endOnce: Middleware = (_request, response, next) => {
  const { end } = response;
  let isEnded = false;

  response.end = (...values): unknown => {
    if (isEnded) return false;

    isEnded = true;

    return Reflect.apply(end, response, values);
  };

  next();
};

// As on-headers does it: the listener runs once
const failAtHead: Middleware = (_request, response, next) => {
  const { writeHead } = response;
  let isDone = false;

  response.writeHead = (...values): unknown => {
    if (!isDone) {
      isDone = true;

      throw new TypeError('a listener of the headers failed');
    }

    return Reflect.apply(writeHead, response, values);
  };

  next();
};

const ask = async (
  adapter: BunAdapter | NodeAdapter,
  path: string,
  middleware: readonly Middleware[],
): Promise<[status: number, body: string]> => {
  const app = await NestFactory.create(AnswersModule, adapter, { logger: false });

  for (const one of middleware) app.use(one);

  await app.listen(0, Loopback.host);

  try {
    const response = await fetch(`${await app.getUrl()}/${path}`);

    return [response.status, await response.text()];
  } finally {
    await app.close();
  }
};

describe('An answer of a handler, when middleware has replaced end()', () => {
  it.each(['object', 'text', 'bytes', 'error'])(
    'is that of the exception filter when a listener of the headers fails: %s',
    async (path) => {
      // When
      const answers = await Promise.all([
        ask(new BunAdapter(), path, [failAtHead, endOnce]),
        ask(new NodeAdapter(), path, [failAtHead, endOnce]),
      ]);

      // Then
      expect(answers[0]).toEqual(answers[1]);
      expect(answers[0][0]).toBe(500);
    },
  );

  it('is that of the exception filter for a handler that returns nothing, which hangs on Node', async () => {
    // When
    const [status] = await ask(new BunAdapter(), 'nothing', [failAtHead, endOnce]);

    // Then
    expect(status).toBe(500);
  });

  it.each(['invalid', 'passed-on', 'zero'])(
    'is a 500 with a status that Bun does not send: %s',
    async (path) => {
      // When
      const [status] = await ask(new BunAdapter(), path, [endOnce]);

      // Then
      expect(status).toBe(500);
    },
  );

  it.each(['object', 'text', 'bytes', 'nothing', 'error'])(
    'is the same as without it: %s',
    async (path) => {
      // When
      const [plain, replaced] = await Promise.all([
        ask(new BunAdapter(), path, []),
        ask(new BunAdapter(), path, [endOnce]),
      ]);

      // Then
      expect(replaced).toEqual(plain);
    },
  );

  it.each([
    ['BunAdapter', (): BunAdapter => new BunAdapter()],
    ['NodeAdapter', (): NodeAdapter => new NodeAdapter()],
  ])('has the text of its status for an access log on %s', async (_name, create) => {
    // Given
    const messages: unknown[] = [];

    const log: Middleware = (_request, response, next) => {
      const { end } = response;

      messages.push(response.statusMessage);

      response.end = (...values): unknown => {
        const result = Reflect.apply(end, response, values);

        messages.push(response.statusMessage);

        return result;
      };

      next();
    };

    // When
    await ask(create(), 'error', [log]);

    // Then
    expect(messages).toEqual([undefined, "I'm a Teapot"]);
  });
});
