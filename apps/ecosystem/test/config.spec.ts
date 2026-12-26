import { Controller, Get, Inject, Module } from '@nestjs/common';
import type { INestApplication, Type } from '@nestjs/common';
import { ConfigModule, ConfigService, registerAs } from '@nestjs/config';

import { z } from 'zod';

import { TemporaryFolder } from './testing/temporary-folder.ts';
import { TestApp } from './testing/test-app.ts';

const folder = await TemporaryFolder.create({
  '.env': 'SHOP_PORT=8080\nSHOP_PASSWORD=pa$word\nSHOP_REGION=file\n',
  'read.ts': `
    import { ConfigModule, ConfigService } from '${Bun.resolveSync('@nestjs/config', import.meta.dir)}';

    await ConfigModule.forRoot();
    console.log(new ConfigService().get('SHOP_PASSWORD'));
  `,
});

const shopConfig = registerAs('shop', () => ({
  password: process.env['SHOP_PASSWORD'],
  region: process.env['SHOP_REGION'],
}));

@Controller()
class ShopController {
  constructor(
    private readonly config: ConfigService,
    @Inject(shopConfig.KEY) private readonly shop: ReturnType<typeof shopConfig>,
  ) {}

  @Get('shop')
  public show(): object {
    return {
      port: this.config.get<unknown>('SHOP_PORT'),
      region: this.config.get<unknown>('shop.region'),
      shop: this.shop,
    };
  }
}

const createModule = (schema: z.ZodType): Type => {
  @Module({
    imports: [
      ConfigModule.forRoot({
        envFilePath: `${folder.path}/.env`,
        load: [shopConfig],
        validationSchema: schema,
      }),
    ],
    controllers: [ShopController],
  })
  class ShopModule {}

  return ShopModule;
};

const forgetVariables = (): void => {
  for (const name of ['SHOP_PORT', 'SHOP_PASSWORD', 'SHOP_REGION']) delete process.env[name];
};

afterAll(async () => {
  await folder[Symbol.asyncDispose]();
});

describe.each(TestApp.adapters)('@nestjs/config on %s', (_name, createAdapter) => {
  let app: INestApplication | undefined;

  beforeEach(() => {
    app = undefined;
    forgetVariables();
  });

  afterEach(async () => {
    await app?.close();
    forgetVariables();
  });

  it('gives converted values and namespaces, those of the process before the file', async () => {
    // Given
    process.env['SHOP_REGION'] = 'process';

    app = await TestApp.start(
      createModule(z.object({ SHOP_PORT: z.coerce.number() })),
      createAdapter(),
    );

    // When
    const response = await TestApp.get(app, '/shop');

    // Then
    expect(await response.json()).toEqual({
      port: 8080,
      region: 'process',
      shop: { password: 'pa$word', region: 'process' },
    });
  });

  it('stops the start when a variable is missing', async () => {
    // Given
    const module = createModule(z.object({ SHOP_KEY: z.string() }));

    // When
    const start = TestApp.start(module, createAdapter());

    // Then
    await expect(start).rejects.toThrow('SHOP_KEY');
  });
});

describe('@nestjs/config in a program of its own', () => {
  it('reads .env as it is written when Bun leaves the file alone', async () => {
    // Given
    const command = [process.execPath, '--no-env-file', 'read.ts'];

    // When
    const program = Bun.spawn(command, { cwd: folder.path, stderr: 'inherit' });

    // Then
    expect(await new Response(program.stdout).text()).toBe('pa$word\n');
  });
});
