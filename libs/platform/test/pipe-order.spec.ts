import { Controller, Get, HttpException, Module, Param } from '@nestjs/common';
import type { PipeTransform } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '../src/index.ts';
import type { NestBunApplication } from '../src/index.ts';

const pass = (value: unknown): unknown => value;

const refuse = (name: string): never => {
  throw new HttpException(name, 422);
};

// "+" waits for a promise, "~" for a few more
const pipes: Readonly<Record<string, (name: string) => PipeTransform>> = {
  yes: () => ({ transform: pass }),
  no: (name) => ({ transform: () => refuse(name) }),
  '+yes': () => ({ transform: async (value: unknown) => value }),
  '+no': (name) => ({ transform: async () => refuse(name) }),
  '~no': (name) => ({
    transform: async (): Promise<never> => {
      await Promise.resolve().then(pass).then(pass);

      return refuse(name);
    },
  }),
};

const kinds = Object.keys(pipes);

const chains: readonly string[][] = [
  ...kinds.map((kind) => [kind]),
  ...['yes', '+yes'].flatMap((first) => kinds.map((second) => [first, second])),
  ['yes', 'yes', 'no'],
  ['yes', 'yes', '+no'],
  ['yes', '+yes', 'no'],
  ['+yes', 'yes', 'no'],
  ['yes', 'yes', 'yes', 'no'],
];

const lastChains: readonly string[][] = [[], ['no'], ['+no'], ['+yes', 'no']];

const cases = chains.flatMap((first) =>
  chains.flatMap((second) => lastChains.map((third) => [first, second, third])),
);

class CasesController {
  public readonly name: string = 'cases';
}

// As decorators would do it, for more routes than anybody would write
for (const [index, params] of cases.entries()) {
  const method = `case${index}`;
  const { prototype } = CasesController;

  const descriptor = { value: (): string => 'in', configurable: true, writable: true };

  Object.defineProperty(prototype, method, descriptor);

  for (const [position, chain] of params.entries()) {
    const own = chain.flatMap((kind, step) => pipes[kind]?.(`${position}.${step} ${kind}`) ?? []);

    Param(`p${position}`, ...own)(prototype, method, position);
  }

  Get(`${index}/:p0/:p1/:p2`)(prototype, method, descriptor);
}

Controller()(CasesController);

@Module({ controllers: [CasesController] })
class CasesModule {}

const start = async (fastRoutes: boolean): Promise<NestBunApplication> => {
  const app = await NestFactory.create<NestBunApplication>(
    CasesModule,
    new BunAdapter({ fastRoutes }),
    { logger: false },
  );

  await app.init();

  return app;
};

describe('The pipes of several parameters', () => {
  let apps: NestBunApplication[];

  beforeAll(async () => {
    apps = await Promise.all([start(true), start(false)]);
  });

  afterAll(async () => {
    await Promise.all(apps.map((app) => app.close()));
  });

  it('give the client the same error as in Nest, whichever fail', async () => {
    // When
    const [fast, plain] = await Promise.all(
      apps.map((app) =>
        Promise.all(
          cases.map(async (_params, index) => (await app.inject(`/${index}/a/b/c`)).body),
        ),
      ),
    );

    // Then
    const different = cases
      .map((params, index) => ({ params, fast: fast?.[index], plain: plain?.[index] }))
      .filter((answer) => answer.fast !== answer.plain);

    expect(different).toEqual([]);
    expect(new Set(plain).size).toBeGreaterThan(20);
  });
});
