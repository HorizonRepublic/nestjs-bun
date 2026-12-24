import { once } from 'node:events';
import { connect } from 'node:net';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import {
  Catch,
  Controller,
  Get,
  Injectable,
  Logger,
  Module,
  Param,
  Req,
  Scope,
  StreamableFile,
  UseFilters,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type {
  CallHandler,
  CanActivate,
  ExceptionFilter,
  INestApplication,
  NestInterceptor,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { GuardsConsumer, InterceptorsConsumer, PipesConsumer } from '@nestjs/core/internal';
import { RouteParamsFactory } from '@nestjs/core/router/route-params-factory.js';
import { RouterExecutionContext } from '@nestjs/core/router/router-execution-context.js';
import { RouterProxy } from '@nestjs/core/router/router-proxy.js';
import { RouterResponseController } from '@nestjs/core/router/router-response-controller.js';
import { NodeAdapter } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';

import { catchError, finalize, lastValueFrom, map, NEVER, Observable, of, timeout } from 'rxjs';

import { BunHttpRequest } from '../src/adapters/bun-http-request.ts';
import { BunAdapter } from '../src/index.ts';
import { NestParts } from '../src/nest/nest-parts.ts';
import { Loopback } from '../src/testing/loopback.ts';
import type { NestRouterContext } from '../src/types/nest-route.ts';

let source: Readable;
let running = 0;
let filtered = 0;
let socket: BunHttpRequest['socket'] | null = null;

const openSource = (): Readable => {
  source = new Readable({ read: (): undefined => undefined });

  return source;
};

@Injectable()
class Refusing implements CanActivate {
  public canActivate(): boolean {
    return false;
  }
}

@Injectable()
class Passing implements NestInterceptor {
  public intercept(_context: unknown, next: CallHandler): Observable<unknown> {
    return next.handle();
  }
}

@Injectable()
class Replacing implements NestInterceptor {
  public intercept(_context: unknown, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(map(() => 'replaced'));
  }
}

@Injectable()
class Failing implements NestInterceptor {
  public intercept(_context: unknown, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      map(() => {
        throw new TypeError('after the handler');
      }),
    );
  }
}

@Injectable()
class Impatient implements NestInterceptor {
  public intercept(_context: unknown, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      timeout(5),
      catchError(() => of('too late')),
    );
  }
}

@Injectable()
class Finalizing implements NestInterceptor {
  public intercept(_context: unknown, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      finalize(() => {
        throw new TypeError('in finalize()');
      }),
    );
  }
}

@Catch()
class BrokenFilter implements ExceptionFilter {
  public catch(): never {
    filtered++;

    throw new TypeError('in the filter');
  }
}

/** Goes on without the handler, but does not stop it. */
@Injectable()
class Racing implements NestInterceptor {
  public async intercept(_context: unknown, next: CallHandler): Promise<Observable<unknown>> {
    const handled = lastValueFrom(next.handle()).then(() => 'handled');

    return of(await Promise.race([handled, Bun.sleep(5).then(() => 'too late')]));
  }
}

@Injectable({ scope: Scope.REQUEST })
class RequestState {}

@Controller()
class StackController {
  @Get('stack')
  public stack(): string {
    return new Error('stack').stack ?? '';
  }

  @Get('refused')
  @UseGuards(Refusing)
  public refused(): string {
    return 'in';
  }

  @Get('replaced')
  @UseInterceptors(Replacing)
  public replaced(): StreamableFile {
    return new StreamableFile(openSource());
  }

  @Get('failed')
  @UseInterceptors(Failing)
  public failed(): Readable {
    return openSource();
  }

  @Get('late')
  @UseInterceptors(Impatient)
  public async late(): Promise<Readable> {
    await Bun.sleep(15);

    return openSource();
  }

  @Get('raced')
  @UseInterceptors(Racing)
  public async raced(): Promise<Readable> {
    await Bun.sleep(15);

    return openSource();
  }

  @Get('finalize/:how')
  @UseInterceptors(Finalizing)
  public finalize(@Param('how') how: string): Observable<unknown> {
    if (how === 'fails') throw new TypeError('in the handler');

    return NEVER;
  }

  @Get('filter')
  @UseFilters(BrokenFilter)
  public filter(): never {
    throw new TypeError('in the handler');
  }

  @Get('waits/:how')
  @UseInterceptors(Passing)
  public async waits(
    @Param('how') how: string,
    @Req() request: BunHttpRequest,
  ): Promise<Observable<unknown>> {
    ({ socket } = request);

    if (how === 'later') await Bun.sleep(30);
    if (how === 'short') return of('done');

    return new Observable((): (() => void) => {
      running++;

      return () => {
        running--;
      };
    });
  }
}

@Controller('scoped')
class ScopedController {
  public constructor(public readonly state: RequestState) {}

  @Get('stack')
  public stack(): string {
    return new Error('stack').stack ?? '';
  }
}

@Module({ controllers: [StackController, ScopedController], providers: [RequestState] })
class StackModule {}

const buildRouter = (guardsConsumer: object): NestRouterContext =>
  Object.assign(Object.create(RouterExecutionContext.prototype), {
    guardsConsumer,
    paramsFactory: new RouteParamsFactory(),
    responseController: Object.create(RouterResponseController.prototype),
    interceptorsConsumer: new InterceptorsConsumer(),
    pipesConsumer: new PipesConsumer(),
  });

describe('fastRoutes', () => {
  let app: INestApplication;

  const start = async (adapter: BunAdapter | NodeAdapter = new BunAdapter()): Promise<void> => {
    app = await NestFactory.create(StackModule, adapter, { logger: false });
    await app.listen(0, Loopback.host);
  };

  const ask = async (path: string): Promise<Response> => fetch(`${await app.getUrl()}/${path}`);

  const isFast = async (path = 'stack'): Promise<boolean> => {
    const stack = await (await ask(path)).text();

    return !stack.includes('router-execution-context');
  };

  afterEach(async () => {
    await app.close();
  });

  it.each(['stack', 'scoped/stack'])(
    'takes the short way to %s, unless turned off',
    async (path) => {
      // Given
      await start();

      const isOn = await isFast(path);

      await app.close();
      await start(new BunAdapter({ fastRoutes: false }));

      // Then
      expect([isOn, await isFast(path)]).toEqual([true, false]);
    },
  );

  it('knows the installed version of Nest', async () => {
    // Given
    await start();

    const parts = await NestParts.load();

    // Then: for a new one, read what has changed in the methods before adding its print
    expect([
      '2f019c05456c6cb8c3219e5ddc3015f1',

      // With the coverage on
      '5612af06fc8f64a0f24e2afa9c6d68aa',
    ]).toContain(parts?.print ?? '');
  });

  it('leaves the routes of other adapters alone', async () => {
    // Given
    await start();

    const other = await NestFactory.create(StackModule, new NodeAdapter(), { logger: false });

    await other.listen(0, Loopback.host);

    // When
    const stack = await (await fetch(`${await other.getUrl()}/stack`)).text();

    await other.close();

    // Then
    expect(stack).toContain('router-execution-context');
    expect(await isFast()).toBe(true);
  });

  it.each([
    ['a method of the router', RouterExecutionContext.prototype, 'create'],
    ['how guards are asked', GuardsConsumer.prototype, 'tryActivate'],
  ])('steps aside for a tool that replaced %s', async (_what, owner, name) => {
    // Given
    const log = jest.spyOn(Logger.prototype, 'log').mockReturnValue(undefined);
    const original: (...args: unknown[]) => unknown = Reflect.get(owner, name);
    let count = 0;

    Object.assign(owner, {
      [name](...args: unknown[]): unknown {
        count++;

        return Reflect.apply(original, this, args);
      },
    });

    try {
      await start();

      // When
      const refused = await ask('refused');

      // Then
      expect(refused.status).toBe(403);
      expect(count).toBeGreaterThan(0);

      expect(log.mock.calls.filter(([text]) => String(text).includes('fastRoutes'))).toHaveLength(
        1,
      );
    } finally {
      Object.assign(owner, { [name]: original });
      log.mockRestore();
    }

    await app.close();
    await start();
    expect(await isFast()).toBe(true);
  });

  it('notices a guards consumer that differs by an operator', async () => {
    // Given
    // oxlint-disable-next-line typescript/unbound-method -- put back as it was
    const { tryActivate } = GuardsConsumer.prototype;

    const copy = {
      async tryActivate(
        this: GuardsConsumer,
        guards: CanActivate[],
        args: unknown[],
        instance: object,
        callback: () => unknown,
        type?: string,
      ): Promise<boolean> {
        const context = this.createContext(args, instance, callback);

        context.setType(type ?? 'http');

        const [guard] = guards;
        const answer: unknown = await guard?.canActivate(context);

        return answer === true;
      },
    };

    Object.assign(GuardsConsumer.prototype, copy);

    try {
      // When
      await start();

      // Then
      expect(await isFast()).toBe(false);
    } finally {
      Object.assign(GuardsConsumer.prototype, { tryActivate });
    }
  });

  it('asks a guard that was added after the first request to a scoped route', async () => {
    // Given
    await start();

    const before = await ask('scoped/stack');

    // When
    app.useGlobalGuards(new Refusing());

    const after = await ask('scoped/stack');

    // Then
    expect([before.status, after.status]).toEqual([200, 403]);
  });

  it.each(['finalize/fails', 'finalize/forever'])(
    'survives a finalize() that throws: %s',
    async (path) => {
      // Given
      const failures: unknown[] = [];

      const note = (error: unknown): void => {
        failures.push(error);
      };

      process.on('unhandledRejection', note).on('uncaughtException', note);
      await start();

      // When
      await fetch(`${await app.getUrl()}/${path}`, { signal: AbortSignal.timeout(30) }).catch(
        () => undefined,
      );

      await Bun.sleep(30);
      process.off('unhandledRejection', note).off('uncaughtException', note);

      // Then
      expect(failures).toEqual([]);
    },
  );

  it('asks an exception filter that fails only once', async () => {
    // Given
    await start();
    filtered = 0;

    // When
    const { status } = await ask('filter');

    // Then
    expect([status, filtered]).toEqual([500, 1]);
  });

  it('knows Nest in a bundle, minified or not', async () => {
    // Given
    const entry = join(import.meta.dir, 'fixtures', 'nest-print.ts');

    const run = async (minify: boolean): Promise<string> => {
      const { outputs } = await Bun.build({
        entrypoints: [entry],
        target: 'bun',
        minify,
        external: ['@nestjs/microservices', '@nestjs/websockets'],
      });

      const code = await outputs[0]?.text();

      const child = Bun.spawn(['bun', 'run', '-'], {
        stdin: new Blob([code ?? '']),
        stdout: 'pipe',
      });

      return new Response(child.stdout).text();
    };

    // Then
    expect(await Promise.all([run(false), run(true)])).toEqual(['false,true', 'false,true']);
  });

  it('steps aside for a router whose own guards consumer was changed', async () => {
    // Given
    await start();

    const parts = await NestParts.load();

    const proxy = new RouterProxy();

    const changed = Object.defineProperty(new GuardsConsumer(), 'tryActivate', {
      value: () => true,
    });

    // Then
    expect(parts?.isKnown(buildRouter(new GuardsConsumer()), proxy)).toBe(true);
    expect(parts?.isKnown(buildRouter(changed), proxy)).toBe(false);
  });

  it('uses the guard a test puts in its place', async () => {
    // Given
    const module = await Test.createTestingModule({ imports: [StackModule] })
      .overrideGuard(Refusing)
      .useValue({ canActivate: () => true })
      .compile();

    app = module.createNestApplication(new BunAdapter(), { logger: false });
    await app.listen(0, Loopback.host);

    // Then
    expect((await ask('refused')).status).toBe(200);
  });

  it.each([
    ['replaced', 200],
    ['failed', 500],
    ['late', 200],
    ['raced', 200],
  ])('closes the stream of a handler that is not sent: %s', async (path, status) => {
    // Given
    await start();

    // When
    const response = await ask(path);

    await response.text();
    await Bun.sleep(30);

    // Then
    expect(response.status).toBe(status);
    expect(source.destroyed).toBe(true);
  });

  it.each([
    ['still waits for', 'forever', 20],
    ['only then begins', 'later', 5],
  ])('stops what a handler %s once its client has left', async (_when, how, wait) => {
    // Given
    await start();
    running = 0;

    const { port } = new URL(await app.getUrl());
    const client = connect(Number(port), Loopback.host);

    client.write(`GET /waits/${how} HTTP/1.1\r\nHost: x\r\n\r\n`);
    await once(client, 'connect');
    await Bun.sleep(wait);

    // When
    client.destroy();
    await Bun.sleep(60);

    // Then
    expect(running).toBe(0);
  });

  it('watches no client after its answer', async () => {
    // Given
    await start();

    // When
    const answer = await (await ask('waits/short')).text();

    // Then
    expect(answer).toBe('done');
    expect(socket?.listenerCount('close')).toBe(0);
  });
});
