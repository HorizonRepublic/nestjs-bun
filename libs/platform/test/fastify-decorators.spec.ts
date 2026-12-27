import type { Type } from '@nestjs/common';
import { Controller, Get, Logger, Module, Post, Version, VersioningType } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { RouteConfig, RouteConstraints, RouteSchema } from '@nestjs/platform-fastify';

import type { NestBunApplication } from '../src/index.ts';
import { BunAdapter } from '../src/index.ts';

const schema = { response: { 200: { type: 'object', properties: { name: { type: 'string' } } } } };

@Controller('users')
class UsersController {
  @Get(['', 'all'])
  @RouteSchema(schema)
  public find(): object {
    return { name: 'Tom', password: 'secret' };
  }

  @Post()
  @Version('2')
  @RouteSchema(schema)
  @RouteConstraints({ version: '2.x' })
  public create(): void {}

  @Get('files/*path')
  @RouteConstraints({ host: 'files.test' })
  public read(): void {}

  @Get('plain')
  @RouteConfig({ output: 'any' })
  public answer(): string {
    return 'plain';
  }
}

@Controller('plain')
class PlainController {
  @Get()
  public answer(): string {
    return 'plain';
  }
}

describe('Decorators of @nestjs/platform-fastify', () => {
  let warnings: ReturnType<typeof jest.spyOn>;
  let app: NestBunApplication;

  const start = async (controller: Type, fastRoutes: boolean): Promise<void> => {
    @Module({ controllers: [controller] })
    class AppModule {}

    app = await NestFactory.create<NestBunApplication>(AppModule, new BunAdapter({ fastRoutes }), {
      logger: false,
    });

    app.setGlobalPrefix('api').enableVersioning({ type: VersioningType.HEADER, header: 'version' });
    await app.init();
  };

  beforeEach(() => {
    warnings = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await app.close();
  });

  it.each([true, false])(
    'are named once at the start with their routes (fastRoutes: %p)',
    async (fastRoutes) => {
      // When
      await start(UsersController, fastRoutes);
      await app.inject('/api/users');

      // Then
      expect(warnings.mock.calls).toEqual([
        [
          expect.stringContaining(
            [
              '@RouteSchema() of UsersController.find',
              '@RouteSchema() of UsersController.create',
              '@RouteConstraints() of UsersController.create',
              '@RouteConstraints() of UsersController.read.',
            ].join(', '),
          ),
        ],
      ]);
    },
  );

  it('are not mentioned when there are none', async () => {
    // When
    await start(PlainController, true);

    // Then
    expect(warnings).not.toHaveBeenCalled();
  });
});
