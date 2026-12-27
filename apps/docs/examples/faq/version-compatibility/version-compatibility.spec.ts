import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ExecutionContextHost } from '@nestjs/core/internal';

import { BunAdapter } from '@nestjs-bun/platform';

import { CatsModule } from '../../production/observability/cats.module.ts';

const root = new URL('../../../../../', import.meta.url);

const readPackage = async (
  name: string,
): Promise<Record<string, Record<string, string>>> =>
  Bun.file(new URL(`libs/${name}/package.json`, root)).json();

describe('FAQ / Version compatibility', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([
    ['platform', ['common', 'core']],
    ['platform-ws', ['common', 'websockets']],
    ['platform-socket.io', ['common', 'websockets', 'platform-socket.io']],
  ])(
    'asks for the versions of the introduction in @nestjs-bun/%s',
    async (name, nest) => {
      const { engines, peerDependencies } = await readPackage(name);

      expect(engines?.['bun']).toBe('>=1.5.0');
      expect(nest.map((part) => peerDependencies?.[`@nestjs/${part}`])).toEqual(
        nest.map(() => '^12.7.0'),
      );
      expect(peerDependencies?.['rxjs']).toBe('^7.5.5');
    },
  );

  it('writes a line when routes run in the usual way', async () => {
    const lines: unknown[] = [];

    jest.spyOn(Logger.prototype, 'log').mockImplementation((message: unknown) => {
      lines.push(message);
    });

    // As in a version of Nest that has changed this method
    const switchToHttp = Reflect.get(
      ExecutionContextHost.prototype,
      'switchToHttp',
    );

    jest
      .spyOn(ExecutionContextHost.prototype, 'switchToHttp')
      .mockImplementation(switchToHttp);

    const app = await NestFactory.create(CatsModule, new BunAdapter());

    await app.init();
    await app.close();

    expect(lines).toContain(
      '"fastRoutes" is off: not for this version of Nest, or a tool changed it',
    );
  });
});
