import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import {
  Catch,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpException,
  Module,
  Redirect,
  Render,
  Res,
  UseFilters,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NodeAdapter } from '@nestjs/platform-node';

// @ts-expect-error -- the package ships no types
import ejs from 'ejs';

import { BunAdapter } from '../src/index.ts';
import type { BunHttpResponse } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';

interface Replaced {
  statusCode: number;
  statusMessage?: string;
  readonly headersSent: boolean;
  setHeader(name: string, value: string): unknown;
  _implicitHeader(): void;
  send(this: void, body: unknown): unknown;
  end(this: void, ...values: readonly unknown[]): unknown;
  writeHead(this: void, ...values: readonly unknown[]): unknown;
}

const views = join(tmpdir(), `replaced-end-${process.pid}`);

type Middleware = (request: unknown, response: Replaced, next: () => void) => void;

const invalidStatus = 999;

@Catch()
class SendingFilter implements ExceptionFilter {
  public catch(_error: unknown, host: ArgumentsHost): void {
    host.switchToHttp().getResponse<BunHttpResponse>().status(500).send('filtered');
  }
}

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

  @Get('sent')
  public send(@Res() response: BunHttpResponse): void {
    response.send('sent');
  }

  @Get('redirect')
  @Redirect('/text')
  public redirect(): void {
    // Only the head goes out
  }

  @Get('no-content')
  @HttpCode(204)
  public giveNoContent(): string {
    return 'not sent';
  }

  @Get('typed-nothing')
  @HttpCode(204)
  @Header('content-type', 'application/json')
  public giveTypedNothing(): void {
    // Only the head goes out
  }

  @Get('unsendable')
  @UseFilters(SendingFilter)
  public giveUnsendable(): object {
    return { large: 1n };
  }

  @Get('view')
  @Render('view')
  public giveView(): object {
    return {};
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

  @Get('invalid-sent')
  public sendInvalidStatus(@Res() response: BunHttpResponse): void {
    response.status(invalidStatus).send('text');
  }

  @Get('invalid-end')
  public endInvalidStatus(@Res() response: BunHttpResponse): void {
    response.statusCode = invalidStatus;
    response.end('text');
  }

  @Get('invalid-nothing')
  @HttpCode(invalidStatus)
  public giveNothingInvalid(): void {
    // Only the head goes out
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

const correct: Middleware = (_request, response, next) => {
  const { end } = response;

  response.end = (...values): unknown => {
    if (response.statusCode === invalidStatus) response.statusCode = 502;

    return Reflect.apply(end, response, values);
  };

  next();
};

const endOnceSilently: Middleware = (_request, response, next) => {
  const { end } = response;
  let isEnded = false;

  response.end = (...values): unknown => {
    if (isEnded) return undefined;

    isEnded = true;

    return Reflect.apply(end, response, values);
  };

  next();
};

const endTwice: Middleware = (_request, response, next) => {
  const { end } = response;

  response.end = (...values): unknown => Reflect.apply(end, response, values);
  next();
};

// Writes the head by itself first, as express-session does before it saves
const endOnceWithHead: Middleware = (_request, response, next) => {
  const { end } = response;
  let isEnded = false;

  response.end = (...values): unknown => {
    if (isEnded) return false;

    isEnded = true;
    // oxlint-disable-next-line no-underscore-dangle -- the name Node gives it
    response._implicitHeader();

    return Reflect.apply(end, response, values);
  };

  next();
};

const passHead: Middleware = (_request, response, next) => {
  const { writeHead } = response;

  response.writeHead = (...values): unknown => Reflect.apply(writeHead, response, values);
  next();
};

// Tells what it has found, as it can only throw afterwards
const addHeader: Middleware = (_request, response, next) => {
  const { end } = response;

  response.end = (...values): unknown => {
    if (!response.headersSent) response.setHeader('x-open', 'yes');

    return Reflect.apply(end, response, values);
  };

  next();
};

// Puts the original back, as some loggers do
const sendOnce: Middleware = (_request, response, next) => {
  const { send } = response;

  response.send = (body): unknown => {
    response.send = send;

    return Reflect.apply(send, response, [body]);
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
): Promise<readonly (number | string | null)[]> => {
  const app = await NestFactory.create(AnswersModule, adapter, { logger: false });

  adapter.setBaseViewsDir(views);
  adapter.setViewEngine({ engine: { ejs } });

  for (const one of middleware) app.use(one);

  await app.listen(0, Loopback.host);

  try {
    const response = await fetch(`${await app.getUrl()}/${path}`, { redirect: 'manual' });

    const { headers } = response;

    return [
      response.status,
      await response.text(),
      headers.get('x-open'),
      headers.get('content-type'),
    ];
  } finally {
    await app.close();
  }
};

describe('An answer of a handler, when middleware has replaced end()', () => {
  beforeAll(async () => {
    await Bun.write(join(views, 'view.ejs'), '<p>view</p>');
  });

  afterAll(async () => {
    await rm(views, { recursive: true });
  });

  it.each(['object', 'text', 'bytes', 'error', 'view'])(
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

  it.each<[string, readonly Middleware[]]>([
    ['nothing', []],
    ['sent', []],
    ['redirect', []],
    ['no-content', []],
    ['typed-nothing', []],
    ['unsendable', []],
    ['text', [sendOnce]],
  ])('leaves the headers open for middleware as NodeAdapter does: %s', async (path, others) => {
    // When
    const middleware = [passHead, addHeader, ...others];

    const answers = await Promise.all([
      ask(new BunAdapter(), path, middleware),
      ask(new NodeAdapter(), path, middleware),
    ]);

    // Then
    expect(answers[0]).toEqual(answers[1]);
  });

  it.each<[string, readonly Middleware[]]>(
    ['invalid', 'passed-on', 'zero', 'invalid-sent', 'invalid-end', 'invalid-nothing'].flatMap(
      (path): [string, readonly Middleware[]][] => [
        [path, [endOnce]],
        [path, [passHead, endOnce]],
        [path, [endOnceWithHead]],
        [path, [endOnceSilently]],
        [path, [endTwice]],
      ],
    ),
  )('is a 500 with a status that Bun does not send: %s', async (path, middleware) => {
    // When
    const [status, body, , type] = await ask(new BunAdapter(), path, middleware);

    // Then: as the exception filter answers
    expect(status).toBe(500);
    expect(body).toContain('"statusCode":');
    expect(type).toContain('application/json');
  });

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

  it('may still get another status from middleware when the handler sends it', async () => {
    // When
    const [status] = await ask(new BunAdapter(), 'invalid-sent', [correct]);

    // Then
    expect(status).toBe(502);
  });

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
