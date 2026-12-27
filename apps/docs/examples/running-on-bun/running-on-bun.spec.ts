import { mkdtempDisposable } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Body, Controller, Module, Post, ValidationPipe } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

import { RunningApp } from '../support/running-app.ts';
import { CatsController } from './cats.controller.ts';
import { CatsService } from './cats.service.ts';
import { CreateCatDto } from './create-cat.dto.ts';
import type { CreateCatDto as CreateCatType } from './create-cat.dto.ts';
import { SizeController } from './size.controller.ts';

@Controller('dtos')
class DtoController {
  @Post('class')
  checked(@Body() cat: CreateCatDto) {
    return cat;
  }

  @Post('type')
  unchecked(@Body() cat: CreateCatType) {
    return cat;
  }
}

@Module({
  controllers: [CatsController, SizeController, DtoController],
  providers: [CatsService],
})
class AppModule {}

const start = async (): Promise<RunningApp> => {
  const app = await NestFactory.create(AppModule, new BunAdapter(), {
    logger: false,
  });

  app.useGlobalPipes(new ValidationPipe());

  return RunningApp.start(app);
};

/** What bun prints for a file of this folder, read from its standard input. */
const run = async (
  code: string,
  options: string[] = [],
  env = {},
): Promise<string> => {
  const child = Bun.spawn([Bun.argv[0] ?? 'bun', ...options, 'run', '-'], {
    cwd: import.meta.dir,
    stdin: new Blob([code]),
    stdout: 'pipe',
    stderr: 'pipe',
    env: { ...Bun.env, NO_COLOR: '1', ...env },
  });

  const [output, errors] = await Promise.all([
    child.stdout.text(),
    child.stderr.text(),
  ]);

  return output + errors;
};

const tsconfig = `--tsconfig-override=${import.meta.dir}/../tsconfig.json`;
const source = Bun.file(`${import.meta.dir}/cats.controller.ts`);

const withoutMetadata = `
import { Body, Controller, Module, Post, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { BunAdapter } from '@nestjs-bun/platform';
import { CatsController } from './cats.controller.ts';
import { CatsService } from './cats.service.ts';
import { CreateCatDto } from './create-cat.dto.ts';
@Controller('dtos') class DtoController {
  @Post() create(@Body() cat: CreateCatDto) { return cat; }
}
@Module({ controllers: [CatsController, DtoController], providers: [CatsService] })
class AppModule {}
const app = await NestFactory.create(AppModule, new BunAdapter(), { logger: ['error'] });
app.useGlobalPipes(new ValidationPipe());
await app.init();
console.log('started');
await app.inject('/cats');
const { statusCode } = await app.inject({ method: 'POST', url: '/dtos', payload: { name: 5 } });
console.log('unchecked:', statusCode);
`;

describe('Running on Bun', () => {
  it('takes a type of a decorated method with "import type"', async () => {
    await using app = await start();

    expect(await (await app.fetch('/cats?breed=Siamese')).json()).toEqual([
      { name: 'Mia', breed: 'Siamese' },
    ]);
  });

  it('stops at the same type with "import"', async () => {
    const code = (await source.text()).replace('import type', 'import');

    expect(await run(code, [tsconfig])).toContain(
      "Export named 'CatFilter' not found in module",
    );
  });

  it('stops without the decorator options', async () => {
    expect(
      await run(await source.text(), ['--tsconfig-override=/dev/null']),
    ).toContain("undefined is not an object (evaluating 'descriptor.value')");
  });

  it.each([
    [{ compilerOptions: { experimentalDecorators: true } }],
    [
      {
        extends: ['./base.json'],
        compilerOptions: { experimentalDecorators: true },
      },
    ],
  ])('starts without metadata, and then fails, with %j', async (config) => {
    await using folder = await mkdtempDisposable(join(import.meta.dir, 'tmp-'));

    await Bun.write(
      join(folder.path, 'base.json'),
      '{"compilerOptions":{"emitDecoratorMetadata":true}}',
    );
    await Bun.write(join(folder.path, 'tsconfig.json'), JSON.stringify(config));

    const output = await run(withoutMetadata, [
      `--tsconfig-override=${folder.path}/tsconfig.json`,
    ]);

    expect(output).toContain('started');
    expect(output).toContain(
      "undefined is not an object (evaluating 'this.cats.find')",
    );
    expect(output).toContain('unchecked: 201');
  });

  it('reads nothing from an "extends" that is a list', async () => {
    await using folder = await mkdtempDisposable(join(import.meta.dir, 'tmp-'));

    const base = `${import.meta.dir}/../tsconfig.json`;
    const file = join(folder.path, 'tsconfig.json');
    const options = [`--tsconfig-override=${file}`];
    const code = await source.text();

    await Bun.write(file, JSON.stringify({ extends: base }));
    expect(await run(code, options)).toBe('');

    await Bun.write(file, JSON.stringify({ extends: [base] }));
    expect(await run(code, options)).toContain("evaluating 'descriptor.value'");
  });

  it.each([
    ['CatsService', "Cannot access 'CatsService' before initialization"],
    ['WrapperType<CatsService>', 'found both'],
  ])('injects services into each other with the type %s', async (type, text) => {
    await using folder = await mkdtempDisposable(join(import.meta.dir, 'tmp-'));

    const write = (name: string, other: string, itsType: string) =>
      Bun.write(
        join(folder.path, `${name}.ts`),
        `import { forwardRef, Inject, Injectable } from '@nestjs/common';
        import { ${other} } from './${other}.ts';
        type WrapperType<T> = T;
        @Injectable() export class ${name} {
          constructor(@Inject(forwardRef(() => ${other})) public readonly other: ${itsType}) {}
        }`,
      );

    await write('CatsService', 'OwnersService', 'WrapperType<OwnersService>');
    await write('OwnersService', 'CatsService', type);

    const output = await run(
      `import { Module } from '@nestjs/common';
      import { NestFactory } from '@nestjs/core';
      import { CatsService } from '${folder.path}/CatsService.ts';
      import { OwnersService } from '${folder.path}/OwnersService.ts';
      @Module({ providers: [CatsService, OwnersService] }) class AppModule {}
      const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
      if (app.get(CatsService).other.other === app.get(CatsService)) console.log('found both');`,
      [tsconfig],
    );

    expect(output).toContain(text);
  });

  it('does not check a DTO that is imported as a type', async () => {
    await using app = await start();

    const init = {
      method: 'POST',
      body: '{"name":5}',
      headers: { 'content-type': 'application/json' },
    };

    expect((await app.fetch('/dtos/class', init)).status).toBe(400);
    expect((await app.fetch('/dtos/type', init)).status).toBe(201);
  });

  it('starts with entities that name each other, but only with Relation', async () => {
    const entity = await Bun.file(`${import.meta.dir}/cat.entity.ts`).text();
    const load = "await import('./owner.entity.ts'); console.log('loaded')";

    expect(await run(load, [tsconfig])).toBe('loaded\n');

    await using folder = await mkdtempDisposable(join(import.meta.dir, 'tmp-'));

    await Bun.write(
      join(folder.path, 'cat.entity.ts'),
      entity.replace('Relation<Owner>', 'Owner'),
    );
    await Bun.write(
      join(folder.path, 'owner.entity.ts'),
      Bun.file(`${import.meta.dir}/owner.entity.ts`),
    );

    expect(
      await run(`await import('${folder.path}/owner.entity.ts')`, [tsconfig]),
    ).toContain("Cannot access 'Owner' before initialization");
  });

  it('reads a number for an enum with ParseIntPipe', async () => {
    await using app = await start();

    expect(await (await app.fetch('/sizes?size=2')).json()).toEqual({
      isLarge: true,
    });
  });

  it('knows the variables of .env before Nest does', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'cats-'));

    await Bun.write(join(folder.path, '.env'), 'DATABASE_PASSWORD=pa$word\n');

    const code = 'console.log(Bun.env.DATABASE_PASSWORD)';
    const cwd = `--cwd=${folder.path}`;

    expect(await run(code, [cwd])).toBe('pa\n');
    expect(await run(code, [cwd, '--no-env-file'])).toBe('undefined\n');

    await Bun.write(join(folder.path, 'bunfig.toml'), 'env = false\n');

    expect(await run(code, [cwd])).toBe('undefined\n');
  });

  it('lets variables of the process win against envFilePath', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'cats-'));

    const envFilePath = join(folder.path, 'dev.env');

    await Bun.write(envFilePath, 'CATS_KNOWN=file\nCATS_NEW=file$x\n');
    Bun.env['CATS_KNOWN'] = 'process';

    const app = await NestFactory.createApplicationContext(
      ConfigModule.forRoot({ envFilePath }),
      {
        logger: false,
      },
    );

    const config = app.get(ConfigService);

    expect([config.get('CATS_KNOWN'), config.get('CATS_NEW')]).toEqual([
      'process',
      'file$x',
    ]);

    delete Bun.env['CATS_KNOWN'];
    delete Bun.env['CATS_NEW'];
    await app.close();
  });
});
