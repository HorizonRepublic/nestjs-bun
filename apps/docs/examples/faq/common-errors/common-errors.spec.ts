import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  Body,
  Controller,
  Get,
  Logger,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';

import { getMetadataArgsStorage } from 'typeorm';

import {
  BunAdapter,
  BunHttpRequest,
  BunHttpResponse,
} from '@nestjs-bun/platform';

import { serveOn } from '../../coming-to-bun/support/serve-on.ts';
import { Cat } from './cat.entity.ts';
import { CatsController } from './cats.controller.ts';
import { OrdersController } from './orders.controller.ts';
import { Provoked } from './provoked.ts';

const nest = `
import { Controller, Get, Injectable, Module, Post, Req } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { BunAdapter } from '@nestjs-bun/platform';
`;

const start = `
@Module({}) class AppModule {}
const app = await NestFactory.create(AppModule, new BunAdapter());
`;

class TemporaryFolder implements AsyncDisposable {
  private constructor(public readonly path: string) {}

  public static async create(
    files: Record<string, string> = {},
  ): Promise<TemporaryFolder> {
    const folder = new TemporaryFolder(await mkdtemp(join(tmpdir(), 'cats-')));

    await Promise.all(
      Object.entries(files).map(([name, text]) =>
        Bun.write(join(folder.path, name), text),
      ),
    );

    return folder;
  }

  public async [Symbol.asyncDispose](): Promise<void> {
    await rm(this.path, { recursive: true });
  }
}

@Controller()
class WrongController {
  @Get('twice')
  public sendTwice(@Res() response: BunHttpResponse): void {
    response.send('one');
    response.send('two');
  }

  @Get('name')
  public setName(@Res() response: BunHttpResponse): void {
    // Tom in Cyrillic letters
    response
      .set('Content-Disposition', 'attachment; filename="\u0422\u043e\u043c.txt"')
      .send('');
  }

  @Post('late')
  public async readLate(
    @Req() request: BunHttpRequest,
    @Res() response: BunHttpResponse,
  ): Promise<void> {
    response.send('done');
    await Array.fromAsync(request);
  }

  @Get('cats/:name')
  public findOne(@Param('name') name: string): string {
    return name;
  }

  @Post('cats')
  public create(@Body() cat: unknown): unknown {
    return cat;
  }
}

describe('FAQ / Common errors', () => {
  it('needs "import type" for a type', async () => {
    const output = await Provoked.byCode(`
      import { Controller, Post, RawBodyRequest, Req } from '@nestjs/common';
      @Controller() class OrdersController {
        @Post() create(@Req() request: RawBodyRequest<Request>) { return request.rawBody; }
      }`);

    expect(output).toContain(
      "SyntaxError: Export named 'RawBodyRequest' not found in module '",
    );

    await using app = await serveOn(new BunAdapter(), OrdersController, {
      rawBody: true,
    });

    const body = new URLSearchParams({ name: 'Tom' });

    expect(
      await (await app.fetch('/orders', { method: 'POST', body })).json(),
    ).toEqual({
      bytes: 8,
    });
  });

  it('needs "import" for a class to inject', async () => {
    const output = await Provoked.byCode(`${nest}
      import type { CatsService } from './first-steps/cats.service.ts';
      @Controller() class CatsController { constructor(private readonly cats: CatsService) {} }
      @Module({ controllers: [CatsController] }) class AppModule {}
      await NestFactory.create(AppModule, new BunAdapter());`);

    expect(output).toContain(
      "Nest can't resolve dependencies of the CatsController (?). Please make sure that the argument at index [0] is available in the current module.",
    );

    expect(output).toContain(
      "This commonly occurs when using 'import type' instead of 'import'",
    );
  });

  it('needs the tsconfig.json of the project', async () => {
    await using elsewhere = await TemporaryFolder.create();

    expect(
      await Provoked.byFile('first-steps/main.ts', elsewhere.path),
    ).toContain(
      "TypeError: undefined is not an object (evaluating 'descriptor.value')",
    );
  });

  it('needs Relation for entities that name each other', async () => {
    const folder = 'faq/common-errors';

    expect(
      await Provoked.byCode(`import './${folder}/cycle/owner.entity.ts';`),
    ).toContain("ReferenceError: Cannot access 'Owner' before initialization.");

    expect(await Provoked.byCode(`import './${folder}/owner.entity.ts';`)).toBe(
      '',
    );
    expect(getMetadataArgsStorage().filterRelations(Cat)).toHaveLength(1);
  });

  it('refuses options it does not know, and seconds', async () => {
    const unknown = await Provoked.byCode(
      `${nest} new BunAdapter({ trustProxies: 'loopback' });`,
    );
    const seconds = await Provoked.byCode(
      `${nest} new BunAdapter({ idleTimeout: 30 });`,
    );
    const hops = await Provoked.byCode(
      `${nest} new BunAdapter({ trustProxy: 1 });`,
    );

    expect(unknown).toContain(
      'UnknownOptionError: BunAdapter has no option "trustProxies"; it takes',
    );

    expect(seconds).toContain(
      'InvalidAdapterOptionError: Option "idleTimeout" of BunAdapter is invalid: got 30; use milliseconds, not the seconds of Bun.serve: 0 for no limit, or 1000 to 255000.',
    );

    expect(hops).toContain(
      'Option "trustProxy" of BunAdapter is invalid: got 1; use true, false,',
    );
  });

  it('has no methods of Express', async () => {
    const output = await Provoked.byCode(
      `${nest}${start} app.set('trust proxy', 1);`,
    );

    expect(output).toContain('TypeError: app.set is not a function.');
  });

  it('needs an adapter for gateways', async () => {
    const output = await Provoked.byCode(`${nest}
      import { WebSocketGateway } from '@nestjs/websockets';
      @WebSocketGateway() class CatsGateway {}
      @Module({ providers: [CatsGateway] }) class AppModule {}
      const app = await NestFactory.create(AppModule, new BunAdapter());
      await app.listen(0);`);

    expect(output).toContain(
      'MissingGatewayAdapterError: Nothing serves the gateways or subscriptions of this application. Before listen(), call app.useWebSocketAdapter() with',
    );
  });

  it('needs a port that nobody has', async () => {
    const taken = Bun.serve({ port: 0, fetch: () => new Response() });
    const { port } = taken;

    const http = await Provoked.byCode(
      `${nest}${start} await app.listen(${port});`,
    );

    const gateway = await Provoked.byCode(`${nest}
      import { WebSocketGateway } from '@nestjs/websockets';
      import { BunWsAdapter } from '@nestjs-bun/platform-ws';
      @WebSocketGateway(${port}) class CatsGateway {}
      @Module({ providers: [CatsGateway] }) class AppModule {}
      const app = await NestFactory.create(AppModule, new BunAdapter());
      app.useWebSocketAdapter(new BunWsAdapter(app));
      await app.listen(0);`);

    await taken.stop();

    expect(http).toContain(
      `error: Failed to start server. Is port ${port} in use?`,
    );

    expect(gateway).toContain(
      `GatewayPortError: Port ${port} of a gateway could not be opened, mostly as it is taken; the log has the reason.`,
    );
  });

  it('runs on Bun only', async () => {
    const node = Bun.which('node');

    // The machine of a reader has one, a container may not
    if (node === null) return;

    const { outputs } = await Bun.build({
      entrypoints: [Bun.resolveSync('@nestjs-bun/platform', import.meta.dirname)],
      target: 'bun',
      external: ['@nestjs/*', 'rxjs'],
    });

    const code = (await outputs[0]?.text()) ?? '';
    const cwd = import.meta.dirname;
    const output = await Provoked.byCommand(
      [node, '--input-type=module', '-'],
      cwd,
      code,
    );

    expect(output).toContain(
      'BunRequiredError: @nestjs-bun/platform runs on Bun 1.5 or newer only: start the application with "bun src/main.ts" and the tests with "bun test".',
    );
  });

  it('tells of wrong answers in the log', async () => {
    const error = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);

    await using app = await serveOn(new BunAdapter(), WrongController, {
      logger: ['error', 'warn'],
    });

    await app.fetch('/twice');
    await app.fetch('/name');
    await app.fetch('/late', { method: 'POST', body: 'x'.repeat(2 ** 21) });

    const errors = error.mock.calls.flat().map(String).join('\n');

    expect(errors).toContain(
      'ResponseAlreadySentError: The response was already sent; remove the second reply or return after the first one.',
    );

    expect(errors).toContain(
      'InvalidHeaderValueError: The value of the "Content-Disposition" header has a character HTTP does not allow; encode it.',
    );

    expect(warn.mock.calls.flat().join('\n')).toContain(
      'The rest of a request body was dropped, as its response was sent first; read it to the end before the reply.',
    );

    error.mockRestore();
    warn.mockRestore();
  });

  it('answers once, also when there is no such cat', async () => {
    await using app = await serveOn(new BunAdapter(), CatsController);

    expect((await app.fetch('/cats/Mia')).status).toBe(404);
    expect(await (await app.fetch('/cats/Tom')).text()).toBe('Tom, a Maine Coon');
  });

  it('refuses what is too long', async () => {
    await using app = await serveOn(new BunAdapter(), WrongController);

    const headers = { 'Content-Type': 'application/json' };
    const body = JSON.stringify({ name: 'a'.repeat(100 * 1024) });
    const large = await app.fetch('/cats', { method: 'POST', headers, body });
    const long = await app.fetch(`/cats/${'a'.repeat(101)}`);

    expect(await large.json()).toEqual({
      statusCode: 413,
      message: 'request entity too large',
    });
    expect(await long.json()).toEqual({
      statusCode: 414,
      message: 'Route parameter too long',
    });
  });

  it('finds tests by the end of their name', async () => {
    const test = "it('runs', () => {});";
    const bun = Bun.argv[0] ?? 'bun';

    await using both = await TemporaryFolder.create({
      'cats.e2e-spec.ts': test,
      'cats.spec.ts': test,
    });

    await using one = await TemporaryFolder.create({ 'cats.e2e-spec.ts': test });

    const run = async (
      folder: TemporaryFolder,
      ...files: string[]
    ): Promise<string> =>
      Provoked.byCommand([bun, 'test', ...files], folder.path);

    expect(await run(one)).toContain('error: 0 test files matching');
    expect(await run(both)).toContain('Ran 1 test across 1 file.');
    expect(await run(both, './cats.e2e-spec.ts', './cats.spec.ts')).toContain(
      'across 2 files.',
    );
  });
});
