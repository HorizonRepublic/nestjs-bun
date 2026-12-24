import {
  Controller,
  createParamDecorator,
  Get,
  Inject,
  Injectable,
  Module,
  Next,
  Req,
  Res,
  Scope,
  UseFilters,
  UseGuards,
  UseInterceptors,
  Version,
  VersioningType,
} from '@nestjs/common';
import type {
  ArgumentsHost,
  CallHandler,
  CanActivate,
  ExceptionFilter,
  ExecutionContext,
  NestInterceptor,
} from '@nestjs/common';
import { NestFactory, REQUEST } from '@nestjs/core';

import type { Observable } from 'rxjs';

import { BunHttpRequest } from '../src/adapters/bun-http-request.ts';
import { BunHttpResponse } from '../src/adapters/bun-http-response.ts';
import { BunAdapter } from '../src/index.ts';
import type { NestBunApplication } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';
import type { NextFunction, RouteHandler } from '../src/types/route.ts';

type Prepare = (created: NestBunApplication, adapter: BunAdapter) => void;

let kept: BunHttpRequest | null = null;

const keep = (request: BunHttpRequest): void => {
  kept = request;
};

const Kept = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  keep(context.switchToHttp().getRequest<BunHttpRequest>());

  return 'kept';
});

@Injectable()
class KeepingGuard implements CanActivate {
  public canActivate(context: ExecutionContext): boolean {
    keep(context.switchToHttp().getRequest<BunHttpRequest>());

    return true;
  }
}

@Injectable()
class KeepingInterceptor implements NestInterceptor {
  public intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    keep(context.switchToHttp().getRequest<BunHttpRequest>());

    return next.handle();
  }
}

class KeepingFilter implements ExceptionFilter {
  public catch(_error: unknown, host: ArgumentsHost): void {
    keep(host.switchToHttp().getRequest<BunHttpRequest>());
    host.switchToHttp().getResponse<BunHttpResponse>().status(400).send('filtered');
  }
}

@Injectable({ scope: Scope.REQUEST })
class KeepingProvider {
  public constructor(@Inject(REQUEST) request: BunHttpRequest) {
    keep(request);
  }
}

@Controller()
class KeepingController {
  @Get('plain')
  public plain(): object {
    return { plain: true };
  }

  @Get('request')
  public request(@Req() request: BunHttpRequest): string {
    keep(request);

    return 'in';
  }

  @Get('response')
  public response(@Res({ passthrough: true }) response: BunHttpResponse): string {
    keep(response.req);

    return 'in';
  }

  @Get('decorator')
  public decorator(@Kept() value: string): string {
    return value;
  }

  @Get('guard')
  @UseGuards(KeepingGuard)
  public guard(): string {
    return 'in';
  }

  @Get('interceptor')
  @UseInterceptors(KeepingInterceptor)
  public interceptor(): string {
    return 'in';
  }

  @Get('filter')
  @UseFilters(KeepingFilter)
  public filter(): never {
    throw new TypeError('for the filter');
  }

  @Get('filter-of-the-answer')
  @UseFilters(KeepingFilter)
  public broken(): object {
    const value: Record<string, unknown> = {};

    value['self'] = value;

    return value;
  }

  @Get('chain')
  @UseGuards(KeepingGuard)
  public chain(@Next() next: NextFunction): void {
    next();
  }

  @Get('chain')
  public chained(): string {
    return 'in';
  }

  @Get('raw')
  public raw(): string {
    return 'in';
  }

  @Get('versioned')
  @Version('1')
  public versioned(): string {
    return 'in';
  }
}

@Controller('scoped')
class ScopedController {
  public constructor(public readonly provider: KeepingProvider) {}

  @Get()
  public scoped(): string {
    return 'in';
  }
}

class KeepingAdapter extends BunAdapter {
  public override reply(response: BunHttpResponse, body: unknown, statusCode?: number): void {
    keep(response.req);
    super.reply(response, body, statusCode);
  }
}

@Module({ controllers: [KeepingController, ScopedController], providers: [KeepingProvider] })
class KeepingModule {}

describe('The headers of a request after its answer', () => {
  let app: NestBunApplication;

  const start = async (prepare: Prepare, adapter = new BunAdapter()): Promise<void> => {
    kept = null;

    app = await NestFactory.create<NestBunApplication>(KeepingModule, adapter, { logger: false });

    prepare(app, adapter);
    await app.listen(0, Loopback.host);
  };

  const readLate = async (path: string): Promise<unknown> => {
    const response = await fetch(`${await app.getUrl()}/${path}`, { headers: { 'x-own': 'late' } });

    await response.text();
    await Bun.sleep(10);

    return kept?.headers['x-own'];
  };

  afterEach(async () => {
    await app.close();
  });

  it.each([
    'request',
    'response',
    'decorator',
    'guard',
    'interceptor',
    'filter',
    'filter-of-the-answer',
    'chain',
    'scoped',
  ])('are there for who got the request in a route: %s', async (path) => {
    // Given
    await start(() => undefined);

    // Then
    expect(await readLate(path)).toBe('late');
  });

  it.each<[string, string, Prepare]>([
    [
      'middleware',
      'plain',
      (created): void => {
        created.use((request: BunHttpRequest, _response: unknown, next: NextFunction) => {
          keep(request);
          next();
        });
      },
    ],
    [
      'the server event',
      'plain',
      (created): void => {
        created.getHttpServer().on('request', keep);
      },
    ],
    [
      'a request hook',
      'plain',
      (_created, adapter): void => {
        adapter.setOnRequestHook((request, _response, done) => {
          keep(request);
          done();
        });
      },
    ],
    [
      'a custom version',
      'versioned',
      (created): void => {
        created.enableVersioning({
          type: VersioningType.CUSTOM,
          extractor: (request) => {
            // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- typed as unknown
            keep(request as BunHttpRequest);

            return '1';
          },
        });
      },
    ],
    [
      'a route of the adapter that went on',
      'raw',
      (_created, adapter): void => {
        adapter.get('/raw', (request, _response, next) => {
          keep(request);
          next();
        });
      },
    ],
  ])('are there for %s', async (_who, path, prepare) => {
    // Given
    await start(prepare);

    // Then
    expect(await readLate(path)).toBe('late');
  });

  it('are there for an adapter with a reply of its own', async () => {
    // Given
    await start(() => undefined, new KeepingAdapter());

    // Then
    expect(await readLate('plain')).toBe('late');
  });

  it.each<[string, (adapter: BunAdapter) => object]>([
    ['one adapter', (adapter): object => adapter],
    ['all adapters', (): object => BunAdapter.prototype],
  ])('are there for a tool that replaced get() of %s', async (_whose, pick) => {
    // Given
    const adapter = new BunAdapter();
    const owner = pick(adapter);
    const before = Object.getOwnPropertyDescriptor(owner, 'get');
    const get: (path: string, handler: RouteHandler) => unknown = Reflect.get(owner, 'get');

    Object.assign(owner, {
      get(path: string, handler: RouteHandler): unknown {
        const watched: RouteHandler = (request, response, next) => {
          keep(request);

          return handler(request, response, next);
        };

        return Reflect.apply(get, this, [path, watched]);
      },
    });

    try {
      await start(() => undefined, adapter);

      // Then
      expect(await readLate('plain')).toBe('late');
    } finally {
      if (before === undefined) Reflect.deleteProperty(owner, 'get');
      else Object.defineProperty(owner, 'get', before);
    }
  });

  it.each(['reply', 'status'])('are there for a tool that replaced %s() late', async (name) => {
    // Given
    const adapter = new BunAdapter();
    const owner: object = adapter;
    const original: (...args: unknown[]) => unknown = Reflect.get(owner, name);

    await start(() => undefined, adapter);

    Object.assign(adapter, {
      [name](response: BunHttpResponse, value: unknown): void {
        keep(response.req);
        Reflect.apply(original, this, [response, value]);
      },
    });

    // Then
    expect(await readLate('plain')).toBe('late');
  });

  it('are not copied when nobody has got the request', async () => {
    // Given
    await start(() => undefined);

    const read = jest.spyOn(BunHttpRequest.prototype, 'readHeaders');

    // When
    await readLate('plain');

    const plain = read.mock.calls.length;

    await readLate('request');

    const shown = read.mock.calls.length;

    read.mockRestore();

    // Then
    expect([plain, shown > 0]).toEqual([0, true]);
  });
});
