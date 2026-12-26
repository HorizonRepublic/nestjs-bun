import { inspect } from 'node:util';

import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import {
  Catch,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpException,
  Logger,
  Module,
  NotFoundException,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NodeAdapter } from '@nestjs/platform-node';

import { BunAdapter } from '../src/index.ts';
import type { BunHttpResponse, NestBunApplication } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';

type Next = (error?: unknown) => void;
type Choose = (error: unknown) => unknown;

@Catch()
class PassingFilter implements ExceptionFilter {
  public constructor(private readonly choose: Choose) {}

  public catch(error: unknown, host: ArgumentsHost): void {
    host.switchToHttp().getNext<Next>()(this.choose(error));
  }
}

@Catch(NotFoundException)
class ReplacingFilter implements ExceptionFilter {
  public catch(_error: unknown, host: ArgumentsHost): void {
    host.switchToHttp().getNext<Next>()(new ForbiddenException('not for you'));
  }
}

@Controller()
class FailingController {
  @Get('refused')
  public refuse(): never {
    throw new HttpException('not you', 401);
  }

  @Get('broken')
  public break(): never {
    throw new TypeError('a secret detail');
  }

  @Get('odd')
  public failOddly(): never {
    throw Object.assign(new TypeError('odd'), { status: 200 });
  }

  @Get('text')
  public failWithText(): never {
    throw Object.assign(new TypeError('gone'), { status: '404' });
  }

  @Get('service')
  public askService(): never {
    throw Object.assign(new TypeError('upstream failed'), {
      config: { headers: { authorization: 'Bearer TOKEN' } },
    });
  }

  @Get('unsendable')
  @HttpCode(999)
  public giveInvalidStatus(): string {
    return 'text';
  }

  @Get('items/:id')
  public find(): string {
    return 'found';
  }
}

@Module({ controllers: [FailingController] })
class FailingModule {}

const ask = async (
  adapter: BunAdapter | NodeAdapter,
  filter: ExceptionFilter,
  path: string,
): Promise<unknown[]> => {
  const app = await NestFactory.create(FailingModule, adapter, { logger: false });

  app.useGlobalFilters(filter);
  await app.listen(0, Loopback.host);

  try {
    const response = await fetch(`${await app.getUrl()}/${path}`);
    const names = ['content-type', 'content-security-policy', 'x-content-type-options'];
    const headers = names.map((name) => response.headers.get(name)?.toLowerCase());

    return [response.status, await response.text(), ...headers];
  } finally {
    await app.close();
  }
};

const compare = (filter: ExceptionFilter, path: string): Promise<unknown[][]> =>
  Promise.all([ask(new BunAdapter(), filter, path), ask(new NodeAdapter(), filter, path)]);

describe('An error that the last exception filter passes on', () => {
  const tooLong = `items/${'x'.repeat(101)}`;

  describe.each<[string, Choose]>([
    ['next(error)', (error): unknown => error],
    ['next()', (): undefined => undefined],
    ['next(null)', (): null => null],
    ["next('route')", (): string => 'route'],
    ["next('router')", (): string => 'router'],
  ])('with %s', (_call, choose) => {
    it.each(['refused', 'broken', 'odd', 'text', tooLong, 'none%20such?a=1'])(
      'is answered as on NodeAdapter: %s',
      async (path) => {
        // When
        const [bun, node] = await compare(new PassingFilter(choose), path);

        // Then
        expect(bun).toEqual(node);
        expect(bun?.[0]).toBeGreaterThanOrEqual(400);
      },
    );
  });

  it('is answered with its status when the filter throws it instead', async () => {
    // Given
    const filter = new PassingFilter((error) => {
      throw error;
    });

    // When
    const [bun, node] = await compare(filter, 'text');

    // Then
    expect(bun).toEqual(node);
  });

  it.each<[string, Choose]>([
    ['an error', (error): unknown => error],
    [
      'an object with a stack',
      (error): object => ({ ...Object(error), stack: 'upstream failed at ...' }),
    ],
  ])('is logged without the fields of %s, which may hold a token', async (_what, choose) => {
    // Given
    const log = jest.spyOn(Logger.prototype, 'error').mockReturnValue();

    // When
    await ask(new BunAdapter(), new PassingFilter(choose), 'service');

    const logged = inspect(log.mock.calls, { depth: null });

    log.mockRestore();

    // Then
    expect(logged).toContain('upstream failed');
    expect(logged).not.toContain('TOKEN');
  });

  it.each([undefined, null, 0])('is a 500 when a filter throws %p', async (nothing) => {
    // Given
    const filter = new PassingFilter(() => {
      throw nothing;
    });

    // When
    const [bun, node] = await compare(filter, 'refused');

    // Then
    expect(bun).toEqual(node);
    expect(bun?.[0]).toBe(500);
  });

  it('is named as on NodeAdapter when a parameter is too long', async () => {
    // Given
    const names: unknown[] = [];

    const filter = new PassingFilter((error) => {
      names.push(Object(error).name);

      return error;
    });

    // When
    await compare(filter, `items/${'x'.repeat(101)}`);

    // Then
    expect([...new Set(names)]).toEqual(['HttpException']);
  });

  it('is answered also behind an end() that works only once', async () => {
    // Given
    const app = await NestFactory.create<NestBunApplication>(FailingModule, new BunAdapter(), {
      logger: false,
    });

    app.useGlobalFilters(new PassingFilter((error) => error));

    app.use((_request: unknown, response: BunHttpResponse, next: Next) => {
      const end = response.end.bind(response);
      let isEnded = false;

      Object.assign(response, {
        end: (...values: Parameters<typeof end>): unknown => {
          if (isEnded) return false;

          isEnded = true;

          return end(...values);
        },
      });

      next();
    });

    await app.listen(0, Loopback.host);

    // When
    const response = await fetch(`${await app.getUrl()}/unsendable`);

    // Then
    expect([response.status, await response.text()]).toEqual([500, 'Internal Server Error']);
    expect((await app.inject('/unsendable')).headers['content-length']).toBe('21');
    await app.close();
  });

  it('goes to the other filters when it takes the place of an unknown path', async () => {
    // When
    const [bun, node] = await compare(new ReplacingFilter(), 'none');

    // Then
    expect(bun).toEqual(node);
    expect(bun?.[0]).toBe(403);
  });
});
