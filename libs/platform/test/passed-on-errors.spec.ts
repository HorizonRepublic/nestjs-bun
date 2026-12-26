import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import { Catch, Controller, Get, HttpException, Module, NotFoundException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NodeAdapter } from '@nestjs/platform-node';

import { BunAdapter } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';

type Next = (error?: unknown) => void;

@Catch()
class PassingFilter implements ExceptionFilter {
  public constructor(private readonly passesError: boolean) {}

  public catch(error: unknown, host: ArgumentsHost): void {
    const next = host.switchToHttp().getNext<Next>();

    if (this.passesError) next(error);
    else next();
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

  @Get('missing')
  public miss(): never {
    throw new NotFoundException();
  }

  @Get('odd')
  public failOddly(): never {
    throw Object.assign(new TypeError('odd'), { status: 200 });
  }
}

@Module({ controllers: [FailingController] })
class FailingModule {}

const ask = async (
  adapter: BunAdapter | NodeAdapter,
  passesError: boolean,
  path: string,
): Promise<unknown[]> => {
  const app = await NestFactory.create(FailingModule, adapter, { logger: false });

  app.useGlobalFilters(new PassingFilter(passesError));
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

describe('An error that the last exception filter passes on', () => {
  it.each(
    ['refused', 'broken', 'missing', 'odd', 'none%20such?a=1'].flatMap((path) => [
      { path, passesError: true },
      { path, passesError: false },
    ]),
  )('is answered as on NodeAdapter: %j', async ({ path, passesError }) => {
    // When
    const answers = await Promise.all([
      ask(new BunAdapter(), passesError, path),
      ask(new NodeAdapter(), passesError, path),
    ]);

    // Then
    expect(answers[0]).toEqual(answers[1]);
    expect(answers[0][0]).toBeGreaterThanOrEqual(400);
  });
});
