import { Controller, Get, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '../../src/index.ts';

@Controller()
class StackController {
  @Get()
  public stack(): string {
    return new Error('stack').stack ?? '';
  }
}

@Module({ controllers: [StackController] })
class StackModule {
  public static readonly host = '127.0.0.1';
}

// Whether the route runs through the interceptors of Nest, although it has none
const isSlow = async (adapter: BunAdapter): Promise<boolean> => {
  const app = await NestFactory.create(StackModule, adapter, { logger: false });

  await app.listen(0, StackModule.host);

  const stack = await (await fetch(await app.getUrl())).text();

  await app.close();

  return stack.includes('intercept');
};

const answers = [
  await isSlow(new BunAdapter()),
  await isSlow(new BunAdapter({ fastRoutes: false })),
];

await Bun.write(Bun.stdout, answers.join());
