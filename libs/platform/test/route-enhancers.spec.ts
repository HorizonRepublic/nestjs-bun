import { AsyncLocalStorage } from 'node:async_hooks';
import { Readable } from 'node:stream';

import {
  Body,
  Catch,
  Controller,
  createParamDecorator,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpException,
  Inject,
  Injectable,
  Module,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Redirect,
  Req,
  Res,
  Scope,
  Sse,
  StreamableFile,
  UseFilters,
  UseGuards,
  UseInterceptors,
  UsePipes,
} from '@nestjs/common';
import type {
  ArgumentMetadata,
  ArgumentsHost,
  CallHandler,
  CanActivate,
  ExceptionFilter,
  ExecutionContext,
  INestApplication,
  MessageEvent,
  NestInterceptor,
  PipeTransform,
  Type,
} from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR, NestFactory, REQUEST } from '@nestjs/core';
import { NodeAdapter } from '@nestjs/platform-node';

import {
  catchError,
  EMPTY,
  from,
  lastValueFrom,
  map,
  of,
  retry,
  switchMap,
  tap,
  throwError,
  timeout,
  timer,
} from 'rxjs';
import type { Observable } from 'rxjs';

import { BunHttpRequest } from '../src/adapters/bun-http-request.ts';
import type { BunHttpResponse } from '../src/index.ts';
import { BunAdapter } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';

const store = new AsyncLocalStorage<string>();
const calls: string[] = [];
let tries = 0;

const readRequest = (context: ExecutionContext): BunHttpRequest =>
  context.switchToHttp().getRequest<BunHttpRequest>();

@Injectable()
class GlobalGuard implements CanActivate {
  public canActivate(context: ExecutionContext): boolean {
    calls.push(`guard ${context.getClass().name}.${context.getHandler().name}`);

    return readRequest(context).query['refuse'] === undefined;
  }
}

@Injectable()
class GlobalInterceptor implements NestInterceptor {
  public intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    calls.push(`interceptor ${context.getType()}`);

    return next.handle();
  }
}

const guardWith = (
  canActivate: (context: ExecutionContext) => ReturnType<CanActivate['canActivate']>,
): CanActivate => ({ canActivate });

const changeable = guardWith(() => false);

const interceptWith = (
  intercept: (next: CallHandler, context: ExecutionContext) => unknown,
): NestInterceptor => ({
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- some give what the types do not allow
  intercept: (context, next) => intercept(next, context) as Observable<unknown>,
});

/** Notes its name, and waits or fails when told to. */
class StepPipe implements PipeTransform {
  public constructor(
    private readonly name: string,
    private readonly wait: number | null = null,
    private readonly fails = false,
  ) {}

  public transform(value: unknown, metadata: ArgumentMetadata): unknown {
    calls.push(`pipe ${this.name} ${metadata.type} ${String(metadata.data)}`);

    const finish = (): unknown => {
      if (this.fails) throw new HttpException(this.name, 422);

      return `${String(value)}${this.name}`;
    };

    return this.wait === null ? finish() : Bun.sleep(this.wait).then(finish);
  }
}

@Catch()
class NamingFilter implements ExceptionFilter {
  public catch(error: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<BunHttpResponse>();

    response.status(418).json({ filtered: String(error), store: store.getStore() ?? null });
  }
}

@Catch()
class TextFilter implements ExceptionFilter {
  public catch(_error: unknown, host: ArgumentsHost): void {
    host.switchToHttp().getResponse<BunHttpResponse>().status(400).send('text');
  }
}

const Later = createParamDecorator(async (data: string, context: ExecutionContext) => {
  await Bun.sleep(1);

  return `${data}${String(readRequest(context).params['id'])}`;
});

const Answer = createParamDecorator((_data: unknown, context: ExecutionContext) =>
  context.switchToHttp().getResponse<BunHttpResponse>(),
);

const Unreadable = createParamDecorator((): never => {
  throw new HttpException('unreadable', 451);
});

class Entity {
  public constructor(public readonly id: number) {}
}

@Controller()
class GuardedController {
  @Get('guards/order')
  @UseGuards(
    guardWith(() => {
      calls.push('first');

      return Bun.sleep(2).then(() => true);
    }),
    guardWith(() => {
      calls.push('second');

      return of(true);
    }),
    guardWith(() => {
      calls.push('third');

      return true;
    }),
  )
  public order(): string {
    calls.push('handler');

    return 'in';
  }

  @Get('guards/no')
  @UseGuards(changeable)
  public no(): string {
    return 'in';
  }

  @Get('guards/late-no')
  @UseGuards(
    guardWith(() => Promise.resolve(false)),
    guardWith(() => {
      calls.push('not asked');

      return true;
    }),
  )
  public lateNo(): string {
    return 'in';
  }

  @Get('guards/second-no')
  @UseGuards(guardWith(() => Promise.resolve(true)), guardWith(() => false))
  public secondNo(): string {
    return 'in';
  }

  @Get('guards/context')
  @UseGuards(
    guardWith((context) => {
      const http = context.switchToHttp();

      http.getResponse<BunHttpResponse>().setHeader('X-Set', typeof http.getNext());

      return http.getRequest() === context.getArgByIndex(0);
    }),
  )
  public context(): string {
    return 'in';
  }

  @Get('guards/own-context')
  @UseGuards(
    guardWith((context) => {
      const own = Object.assign(context, {
        getRequest: () => 'a',
        getResponse: () => 'b',
        getNext: () => 'c',
      });

      return [own.getRequest(), own.getResponse(), own.getNext()].join('') === 'abc';
    }),
  )
  public ownContext(): string {
    return 'in';
  }

  @Get('guards/reset-context')
  @UseGuards(
    guardWith((context) => {
      Object.assign(context.switchToHttp(), { getRequest: () => 'a', getNext: () => 'c' });

      return true;
    }),
    guardWith((context) => {
      const http = context.switchToHttp();

      return http.getRequest() === context.getArgByIndex(0) && http.getNext() !== 'c';
    }),
  )
  public resetContext(): string {
    return 'in';
  }

  @Get('guards/passes-and-refuses')
  @UseGuards(
    guardWith((context) => {
      context.switchToHttp().getNext<() => void>()();

      return false;
    }),
  )
  public passesAndRefuses(): string {
    return 'in';
  }

  @Get('guards/empty')
  @UseGuards(guardWith(() => EMPTY))
  public empty(): string {
    return 'in';
  }

  @Get('guards/nothing')
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a guard that forgot its answer
  @UseGuards(guardWith(() => undefined as unknown as boolean))
  public nothing(): string {
    return 'in';
  }

  @Get('guards/throws')
  @UseGuards(
    guardWith(() => {
      throw new HttpException('who?', 401);
    }),
  )
  public throws(): string {
    return 'in';
  }

  @Get('guards/rejects')
  @UseGuards(guardWith(() => Promise.reject(new HttpException('who?', 401))))
  @UseFilters(NamingFilter)
  public rejects(): string {
    return 'in';
  }

  @Get('guards/store')
  @UseGuards(
    guardWith((context) => {
      // oxlint-disable-next-line typescript/unbound-method -- as some guards do
      const { getRequest } = context.switchToHttp();
      const id = getRequest<BunHttpRequest>().query['id'];

      if (typeof id === 'string') store.enterWith(id);

      return true;
    }),
  )
  public async store(): Promise<object> {
    await Bun.sleep(1);

    return { store: store.getStore() ?? null };
  }
}

@Controller()
class PipedController {
  @Get('pipes/numbers/:id')
  public numbers(
    @Param('id', ParseIntPipe) id: number,
    @Query('page', new ParseIntPipe({ optional: true })) page?: number,
  ): object {
    return { id, page: page ?? null };
  }

  @Get('pipes/order/:a/:b')
  @UsePipes(new StepPipe('1'))
  public order(
    @Param('a', new StepPipe('2')) a: string,
    @Param('b', new StepPipe('3')) b: string,
    @Query('c') c: string,
  ): object {
    return { order: [a, b, c] };
  }

  @Get('pipes/late/:a/:b')
  public late(
    @Param('a', new StepPipe('1', 4), new StepPipe('2')) a: string,
    @Param('b', new StepPipe('3')) b: string,
  ): object {
    return { order: [a, b] };
  }

  @Get('pipes/second-fails/:a/:b')
  public secondFails(
    @Param('a', new StepPipe('1'), new StepPipe('2', null, true)) _a: string,
    @Param('b', new StepPipe('3', null, true)) _b: string,
  ): string {
    return 'in';
  }

  @Get('pipes/faster-fails/:a/:b')
  @UseInterceptors(interceptWith((next) => next.handle()))
  public fasterFails(
    @Param('a', new StepPipe('slow', 8, true)) _a: string,
    @Param('b', new StepPipe('fast', 1, true)) _b: string,
  ): string {
    return 'in';
  }

  @Get('pipes/mixed-fails/:a/:b')
  public mixedFails(
    @Param('a', new StepPipe('late', 1, true)) _a: string,
    @Param('b', new StepPipe('now', null, true)) _b: string,
  ): string {
    return 'in';
  }

  @Get('pipes/later-first/:a/:b')
  public laterFirst(
    @Param('a', ParseIntPipe) _a: number,
    @Param('b', new StepPipe('now', null, true)) _b: string,
  ): string {
    return 'in';
  }

  @Get('params/:id')
  public all(
    @Param() params: object,
    @Query() query: object,
    @Query('q') q: string,
    @Headers('X-Own') own: string,
    @Headers('x-none') none: string | undefined,
    @Later('id-') later: string,
  ): object {
    return { params: { ...params }, query: { ...query }, q, own, none: none ?? null, later };
  }

  @Get('params/unread/:id')
  public unread(
    @Param('id', new StepPipe('refused', null, true)) _id: string,
    @Unreadable() _value: string,
  ): string {
    return 'in';
  }

  @Get('response')
  @UsePipes(new StepPipe('never'))
  public response(@Answer() response: BunHttpResponse, @Req() request: BunHttpRequest): object {
    response.setHeader('X-Set', '1');

    return { method: request.method };
  }

  @Post('body')
  public body(
    @Body('name') name: unknown,
    @Body() body: unknown,
    @Body('none') none: unknown,
  ): object {
    return { name, body, none: none ?? null };
  }
}

@Controller()
class InterceptedController {
  @Get('intercept/map')
  @UseInterceptors(
    interceptWith((next) => next.handle().pipe(map((value) => ({ outer: value })))),
    interceptWith((next) => next.handle().pipe(map((value) => ({ inner: value })))),
  )
  public map(): number {
    return 1;
  }

  @Get('intercept/mixed')
  @UseInterceptors(
    interceptWith((next) => next.handle()),
    interceptWith((next) => next.handle().pipe(map((value) => [value]))),
    interceptWith((next) => next.handle()),
  )
  public mixed(): number {
    return 1;
  }

  @Get('intercept/nested-throws')
  @UseInterceptors(
    interceptWith((next) => next.handle().pipe(map((value) => [value]))),
    interceptWith(() => {
      throw new HttpException('inner', 409);
    }),
  )
  public nestedThrows(): string {
    return 'in';
  }

  @Get('intercept/nested-later')
  @UseInterceptors(
    interceptWith((next) => next.handle().pipe(map((value) => [value]))),
    interceptWith((next) => Bun.sleep(1).then(() => next.handle())),
    interceptWith((next) => next.handle()),
  )
  public nestedLater(): string {
    return 'in';
  }

  @Get('intercept/nested-list')
  @UseInterceptors(
    interceptWith((next) => next.handle().pipe(map((value) => [value]))),
    interceptWith(() => Promise.resolve(['a', 'b'])),
  )
  public nestedList(): string {
    return 'in';
  }

  @Get('intercept/nested-nothing')
  @UseInterceptors(
    interceptWith((next) => next.handle().pipe(map((value) => [value]))),
    interceptWith(() => undefined),
  )
  public nestedNothing(): string {
    return 'in';
  }

  @Get('intercept/instead')
  @UseInterceptors(interceptWith(() => of('cached')))
  public instead(): string {
    calls.push('handler');

    return 'fresh';
  }

  @Get('intercept/empty')
  @UseInterceptors(interceptWith(() => EMPTY))
  public empty(): string {
    return 'in';
  }

  @Get('intercept/later')
  @UseInterceptors(interceptWith((next) => Bun.sleep(1).then(() => next.handle())))
  public later(): string {
    return 'in';
  }

  @Get('intercept/list')
  @UseInterceptors(interceptWith(() => Promise.resolve(['a', 'b'])))
  public list(): string {
    return 'in';
  }

  @Get('intercept/nothing')
  @UseInterceptors(interceptWith(() => undefined))
  public nothing(): string {
    return 'in';
  }

  @Get('intercept/awaits')
  @UseInterceptors(interceptWith(async (next) => of({ seen: await lastValueFrom(next.handle()) })))
  public awaits(): number {
    return 1;
  }

  @Get('intercept/retry')
  @UseInterceptors(interceptWith((next) => next.handle().pipe(retry(2))))
  public retry(): object {
    tries++;

    if (tries % 3 !== 0) throw new HttpException('again', 503);

    return { tries: tries % 3 };
  }

  @Get('intercept/catch')
  @UseInterceptors(
    interceptWith((next) =>
      next.handle().pipe(catchError((error: Error) => of({ caught: error.message }))),
    ),
  )
  public catch(): never {
    throw new HttpException('boom', 500);
  }

  @Get('intercept/throws')
  @UseInterceptors(
    interceptWith(() => {
      throw new HttpException('early', 409);
    }),
  )
  public throws(): string {
    return 'in';
  }

  @Get('intercept/timeout')
  @UseInterceptors(
    interceptWith((next) =>
      next.handle().pipe(
        timeout(5),
        catchError(() => throwError(() => new HttpException('slow', 408))),
      ),
    ),
  )
  public async timeout(): Promise<string> {
    await Bun.sleep(20);

    return 'in';
  }

  @Get('intercept/unsubscribes')
  @UseInterceptors(
    interceptWith(
      (next) =>
        new Promise((resolve, reject) => {
          const subscription = next.handle().subscribe({
            next: (value) => {
              resolve(of(value));
            },
            error: reject,
            complete: () => {
              subscription.unsubscribe();
            },
          });
        }),
    ),
  )
  public unsubscribes(): string {
    return 'in';
  }

  @Get('intercept/store/:id')
  @UseInterceptors(
    interceptWith((next, context) =>
      store.run(String(readRequest(context).params['id']), () => next.handle()),
    ),
  )
  public async store(@Param('id') id: string): Promise<object> {
    await Bun.sleep(1);

    return { id, store: store.getStore() ?? null };
  }

  @Get('intercept/tap')
  @UseInterceptors(
    interceptWith((next) => {
      calls.push('before');

      return next.handle().pipe(
        tap(() => {
          calls.push('after');
        }),
      );
    }),
  )
  public tap(@Query('q', new StepPipe('p')) _q: string): string {
    calls.push('handler');

    return 'in';
  }

  @Get('intercept/observable')
  @UseInterceptors(interceptWith((next) => next.handle().pipe(map((value) => [value]))))
  public observable(): Observable<number> {
    return from([1, 2, 3]);
  }

  @Get('intercept/observable-as-is')
  @UseInterceptors(interceptWith((next) => next.handle()))
  public observableAsIs(): Promise<Observable<number>> {
    return Promise.resolve(timer(1).pipe(switchMap(() => from([1, 2, 3]))));
  }

  @Get('intercept/generator')
  @UseInterceptors(interceptWith((next) => store.run('of the interceptor', () => next.handle())))
  public async *generator(): AsyncGenerator<string> {
    await Bun.sleep(1);
    yield 'read in the store ';
    yield store.getStore() ?? 'none';
  }

  @Get('intercept/observable-value')
  @UseInterceptors(interceptWith((next) => next.handle().pipe(map((value) => of({ value })))))
  public observableValue(): number {
    return 1;
  }

  @Get('intercept/file')
  @UseInterceptors(interceptWith((next) => next.handle()))
  public file(): StreamableFile {
    return new StreamableFile(Buffer.from('file'), { type: 'text/plain' });
  }

  @Get('intercept/wrapped-stream')
  @UseInterceptors(interceptWith((next) => next.handle().pipe(map((data) => ({ data })))))
  public wrappedStream(): Readable {
    return Readable.from(['wrapped']);
  }
}

@Controller()
class AnsweringController {
  @Get('answers/own')
  public own(@Res() response: BunHttpResponse): void {
    setTimeout(() => response.status(202).send('later'), 1);
  }

  @Get('answers/own-value')
  @UseInterceptors(interceptWith((next) => next.handle()))
  public ownValue(@Res() response: BunHttpResponse): string {
    response.send('own');

    return 'ignored';
  }

  @Get('answers/passthrough')
  public passthrough(@Res({ passthrough: true }) response: BunHttpResponse): string {
    response.status(203);

    return 'passed';
  }

  @Get('answers/microtask')
  public microtask(@Res({ passthrough: true }) response: BunHttpResponse): string {
    queueMicrotask(() => response.setHeader('X-Set', 'late'));

    return 'in';
  }

  @Get('answers/code')
  @HttpCode(206)
  @Header('X-Set', '2')
  @Header('Content-Type', 'text/csv')
  public code(): string {
    return 'a,b';
  }

  @Get('answers/typed-failure')
  @Header('Content-Type', 'text/csv')
  @UseInterceptors(interceptWith((next) => next.handle()))
  public typedFailure(): never {
    throw new HttpException({ why: 'object' }, 400);
  }

  @Get('answers/typed-filter')
  @Header('Content-Type', 'text/csv')
  @UseFilters(TextFilter)
  public typedFilter(): never {
    throw new HttpException('typed', 400);
  }

  @Get('answers/circular')
  public circular(): object {
    const value: Record<string, unknown> = {};

    value['self'] = value;

    return value;
  }

  @Get('answers/filtered')
  @UseFilters(NamingFilter)
  public async filtered(): Promise<never> {
    await Bun.sleep(1);

    throw new HttpException('named', 409);
  }

  @Get('guards/:name')
  public other(): string {
    return 'another route';
  }

  @Get('answers/:kind')
  public kind(@Param('kind') kind: string): unknown {
    const kinds: Readonly<Record<string, () => unknown>> = {
      'like-observable': () => {
        const source = from([1, 2, 3]);

        return {
          lift: source.lift.bind(source),
          subscribe: source.subscribe.bind(source),
          pipe: source.pipe.bind(source),
        };
      },
      null: () => null,
      undefined: () => undefined,
      number: () => 5,
      false: () => false,
      text: () => 'text',
      list: () => [1, 2],
      entity: () => new Entity(1),
      map: () => new Map([['a', 1]]),
      date: () => ({ at: new Date(0) }),
      bytes: () => Buffer.from('bytes'),
      observable: () => from([1, 2, 3]),
      'empty-observable': () => EMPTY,
      stream: () => Readable.from(['stream']),
      web: () => new Response('web', { status: 201, headers: { 'X-Set': 'web' } }),
      file: () => new StreamableFile(Buffer.from('file')),
      thenable: () => ({
        // oxlint-disable-next-line unicorn/no-thenable -- as a lazy query is
        then: (resolve: (value: unknown) => void): void => {
          resolve({ lazy: true });
        },
      }),
      nothing: () => {
        throw null;
      },
    };

    const [, make] = Object.entries(kinds).find(([name]) => name === kind) ?? [];

    return make?.();
  }

  @Get('redirect')
  @Redirect('/elsewhere', 302)
  public redirect(): void {
    calls.push('redirect');
  }

  @Sse('events')
  @UseInterceptors(interceptWith((next) => next.handle()))
  public events(): Observable<MessageEvent> {
    return from([{ data: 'one' }, { data: 'two' }]);
  }
}

@Injectable({ scope: Scope.REQUEST })
class RequestReader {
  public constructor(@Inject(REQUEST) private readonly request: BunHttpRequest) {}

  public read(): string {
    return String(this.request.query['id']);
  }
}

@Injectable({ scope: Scope.REQUEST })
class ScopedGuard implements CanActivate {
  public constructor(private readonly reader: RequestReader) {}

  public canActivate(): boolean {
    return this.reader.read() !== 'refused';
  }
}

@Injectable({ scope: Scope.REQUEST })
class BrokenProvider {
  public constructor() {
    throw new HttpException('broken', 503);
  }
}

@Controller('broken')
@UseFilters(NamingFilter)
class BrokenController {
  public constructor(public readonly provider: BrokenProvider) {}

  @Get()
  public never(): string {
    return 'in';
  }
}

@Controller('scoped')
class ScopedController {
  public constructor(private readonly reader: RequestReader) {}

  @Get('plain')
  @UseInterceptors(interceptWith((next) => next.handle()))
  public async plain(@Query('id') id: string): Promise<object> {
    await Bun.sleep(1);

    return { id, read: this.reader.read() };
  }

  @Get('guarded')
  @UseGuards(ScopedGuard)
  public guarded(): string {
    return this.reader.read();
  }

  @Get('fails')
  @UseFilters(NamingFilter)
  public fails(): never {
    throw new HttpException(this.reader.read(), 400);
  }
}

const controllers = [
  GuardedController,
  PipedController,
  InterceptedController,
  ScopedController,
  BrokenController,
  AnsweringController,
];

const providers = [RequestReader, BrokenProvider, ScopedGuard];

@Module({ controllers, providers })
class PlainModule {}

@Module({
  controllers,
  providers: [
    ...providers,
    { provide: APP_GUARD, useClass: GlobalGuard },
    { provide: APP_INTERCEPTOR, useClass: GlobalInterceptor },
  ],
})
class EnhancedModule {}

const paths: readonly string[] = [
  'guards/order',
  'guards/order?refuse',
  'guards/no',
  'guards/late-no',
  'guards/second-no',
  'guards/context',
  'guards/own-context',
  'guards/reset-context',
  'guards/passes-and-refuses',
  'guards/empty',
  'guards/nothing',
  'guards/throws',
  'guards/rejects',
  'guards/store?id=7',
  'guards/store',
  'pipes/numbers/7?page=2',
  'pipes/numbers/7',
  'pipes/numbers/x',
  'pipes/order/a/b?c=c',
  'pipes/late/a/b',
  'pipes/second-fails/a/b',
  'pipes/faster-fails/a/b',
  'pipes/mixed-fails/a/b',
  'pipes/later-first/a/b',
  'params/7?q=1&r=2',
  'params/unread/7',
  'response',
  'intercept/map',
  'intercept/mixed',
  'intercept/nested-throws',
  'intercept/nested-later',
  'intercept/nested-list',
  'intercept/nested-nothing',
  'intercept/instead',
  'intercept/empty',
  'intercept/later',
  'intercept/list',
  'intercept/nothing',
  'intercept/awaits',
  'intercept/retry',
  'intercept/catch',
  'intercept/throws',
  'intercept/timeout',
  'intercept/unsubscribes',
  'intercept/store/7',
  'intercept/tap?q=1',
  'intercept/observable',
  'intercept/observable-as-is',
  'intercept/generator',
  'intercept/observable-value',
  'intercept/file',
  'intercept/wrapped-stream',
  'scoped/plain?id=7',
  'scoped/guarded?id=7',
  'scoped/guarded?id=refused',
  'scoped/fails?id=7',
  'broken',
  'answers/own',
  'answers/own-value',
  'answers/passthrough',
  'answers/microtask',
  'answers/code',
  'answers/typed-failure',
  'answers/typed-filter',
  'answers/circular',
  'answers/filtered',
  'answers/null',
  'answers/undefined',
  'answers/number',
  'answers/false',
  'answers/text',
  'answers/list',
  'answers/entity',
  'answers/map',
  'answers/date',
  'answers/bytes',
  'answers/observable',
  'answers/empty-observable',
  'answers/like-observable',
  'answers/stream',
  'answers/web',
  'answers/file',
  'answers/thenable',
  'answers/nothing',
  'redirect',
  'events',
];

const start = async (
  module: Type,
  adapter: BunAdapter | NodeAdapter,
): Promise<INestApplication> => {
  const app = await NestFactory.create(module, adapter, { logger: false });

  await app.listen(0, Loopback.host);

  return app;
};

const ask = async (app: INestApplication, path: string, init?: RequestInit): Promise<object> => {
  calls.length = 0;

  const response = await fetch(`${await app.getUrl()}/${path}`, {
    redirect: 'manual',
    headers: { 'X-Own': 'own' },
    ...init,
  });

  return {
    status: response.status,
    type: response.headers.get('content-type'),
    set: response.headers.get('x-set'),
    location: response.headers.get('location'),
    text: await response.text(),
    calls: [...calls],
  };
};

describe.each<[string, Type]>([
  ['of routes', PlainModule],
  ['of routes and of the application', EnhancedModule],
])('Guards, interceptors, pipes and filters %s', (_whose, module) => {
  let fast: INestApplication;
  let plain: INestApplication;
  let node: INestApplication;

  beforeAll(async () => {
    fast = await start(module, new BunAdapter());
    plain = await start(module, new BunAdapter({ fastRoutes: false }));
    node = await start(module, new NodeAdapter());
  });

  afterAll(async () => {
    await Promise.all([fast.close(), plain.close(), node.close()]);
  });

  it.each(paths)('answer the same everywhere for /%s', async (path) => {
    // When
    const expected = await ask(plain, path);
    const answers = [await ask(fast, path), await ask(node, path)];

    // Then
    expect(answers).toEqual([expected, expected]);
  });

  it('read a body the same everywhere', async () => {
    // Given
    const init = {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"name":"Ann","age":7}',
    };

    // When
    const expected = await ask(plain, 'body', init);
    const answers = [await ask(fast, 'body', init), await ask(node, 'body', init)];

    // Then
    expect(answers).toEqual([expected, expected]);
    expect(expected).toMatchObject({ status: 201 });
  });

  it.each([
    ['guards/store?id=', 1],
    ['intercept/store/', 2],
    ['scoped/plain?id=', 2],
  ])('keep what belongs to one of many requests apart: %s', async (path, times) => {
    // Given
    const origin = await fast.getUrl();

    // When
    const answers = await Promise.all(
      Array.from({ length: 500 }, async (_value, id) => {
        const response = await fetch(`${origin}/${path}${id}`);

        return { id: String(id), text: await response.text() };
      }),
    );

    // Then
    const mixed = answers.filter(({ id, text }) => text.split(`:"${id}"`).length !== times + 1);

    expect(mixed).toEqual([]);
  });

  it('see a guard that was changed after the start', async () => {
    // Given
    const spy = jest.spyOn(changeable, 'canActivate').mockReturnValue(true);

    // When
    const answers = [await ask(fast, 'guards/no'), await ask(plain, 'guards/no')];

    spy.mockRestore();

    // Then
    expect(answers).toMatchObject([
      { status: 200, text: 'in' },
      { status: 200, text: 'in' },
    ]);
  });
});
