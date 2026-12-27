import {
  Controller,
  Injectable,
  Module,
  Post,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type {
  CanActivate,
  INestApplication,
  MiddlewareConsumer,
  NestModule,
} from '@nestjs/common';
import type { NestInterceptor, PipeTransform } from '@nestjs/common';
import {
  Body,
  Catch,
  ForbiddenException,
  Get,
  HttpException,
} from '@nestjs/common';
import type {
  ArgumentsHost,
  CallHandler,
  ExecutionContext,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { tap } from 'rxjs';

import { BunAdapter } from '@nestjs-bun/platform';
import type {
  BunHttpRequest,
  BunHttpResponse,
  NextFunction,
} from '@nestjs-bun/platform';

import { RunningApp } from '../support/running-app.ts';
import { RunningExample } from '../support/running-example.ts';
import { countErrors } from './errors.ts';

const steps: string[] = [];

const note =
  (name: string) =>
  (
    request: BunHttpRequest,
    _response: BunHttpResponse,
    next: NextFunction,
  ): void => {
    steps.push(request.body === undefined ? name : `${name} with a body`);
    next();
  };

@Injectable()
class Guard implements CanActivate {
  canActivate() {
    steps.push('guard');

    return true;
  }
}

@Injectable()
class Interceptor implements NestInterceptor {
  intercept(_context: ExecutionContext, handler: CallHandler) {
    steps.push('interceptor');

    return handler.handle().pipe(tap(() => steps.push('interceptor again')));
  }
}

@Injectable()
class Pipe implements PipeTransform {
  transform(value: unknown) {
    steps.push('pipe');

    return value;
  }
}

@Catch(HttpException)
class Filter {
  catch(exception: HttpException, host: ArgumentsHost) {
    steps.push('filter');
    host
      .switchToHttp()
      .getResponse<BunHttpResponse>()
      .sendStatus(exception.getStatus());
  }
}

@Controller('cats')
class OrderController {
  @Post()
  @UseGuards(Guard)
  @UseInterceptors(Interceptor)
  create(@Body(Pipe) body: unknown) {
    steps.push('handler');

    return body;
  }

  @Get('closed')
  refuse() {
    throw new ForbiddenException();
  }
}

@Module({ controllers: [OrderController] })
class OrderModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(note('consumer')).forRoutes('cats');
  }
}

const start = async (
  setUp: (app: INestApplication) => unknown,
): Promise<RunningApp> => {
  const app = await NestFactory.create(OrderModule, new BunAdapter(), {
    logger: false,
  });

  app.useGlobalFilters(new Filter());
  await setUp(app);

  return RunningApp.start(app);
};

/** Answers with the body that nobody has read yet. */
const sendUnread = (request: BunHttpRequest, response: BunHttpResponse): void => {
  void Array.fromAsync(request)
    .catch(() => [])
    .then((parts) => response.send(parts.join('') || 'nothing'));
};

const addOpen = (nest: INestApplication, path: string): void => {
  nest
    .getHttpAdapter()
    .get(path, (_request: BunHttpRequest, response: BunHttpResponse) => {
      response.send('open');
    });
};

const post = {
  method: 'POST',
  body: '{}',
  headers: { 'content-type': 'application/json' },
};

describe('Middleware', () => {
  beforeEach(() => {
    steps.length = 0;
  });

  it('runs helmet for each answer', async () => {
    await using app = await RunningExample.start('middleware/main.ts');

    const { headers } = await app.fetch('/cats');

    expect(headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('runs in the order of the page', async () => {
    await using app = await start((nest) => nest.use(note('use')));

    await app.fetch('/cats', post);

    expect(steps).toEqual([
      'use',
      'consumer with a body',
      'guard',
      'interceptor',
      'pipe',
      'handler',
      'interceptor again',
    ]);
  });

  it('sees the body after app.useBodyParser()', async () => {
    await using app = await start((nest) => {
      Object(nest).useBodyParser('json');
      nest.use(note('use'));
    });

    await app.fetch('/cats', post);

    expect(steps[0]).toBe('use with a body');
  });

  it('puts the protections before all middleware', async () => {
    await using app = await start((nest) => {
      nest.use(note('use'));
      nest.enableCsrfProtection();
    });

    const sent = {
      ...post,
      headers: { ...post.headers, 'sec-fetch-site': 'cross-site' },
    };

    expect((await app.fetch('/cats', sent)).status).toBe(403);
    expect(steps).not.toContain('use');
  });

  it('gives errors of earlier middleware to the one with four arguments, not those of routes', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);

    await using app = await start((nest) => {
      nest.use('/broken', () => {
        throw new ForbiddenException('no cats');
      });
      nest.use(countErrors);
    });

    expect((await app.fetch('/broken')).status).toBe(403);
    expect(log.mock.calls).toEqual([['middleware failed:', 'no cats']]);
    expect(steps).toEqual(['filter']);

    expect((await app.fetch('/cats/closed')).status).toBe(403);
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });

  it('leaves the body unread for app.use(), as a proxy needs it', async () => {
    await using early = await start((nest) => nest.use('/cats', sendUnread));
    await using late = await start((nest) => {
      Object(nest).useBodyParser('json');
      nest.use('/cats', sendUnread);
    });

    expect(await (await early.fetch('/cats', post)).text()).toBe('{}');
    expect(await (await late.fetch('/cats', post)).text()).toBe('nothing');
  });

  it('guards a route of the adapter only with app.use() before it', async () => {
    await using app = await start((nest) => {
      nest.use('/docs', (_request: unknown, response: BunHttpResponse) => {
        response.sendStatus(401);
      });
      addOpen(nest, '/docs');
      addOpen(nest, '/docs-json');
      addOpen(nest, '/cats/pages');
    });

    expect((await app.fetch('/docs')).status).toBe(401);
    expect(await (await app.fetch('/docs-json')).text()).toBe('open');
    expect(await (await app.fetch('/cats/pages')).text()).toBe('open');
    expect(steps).toEqual([]);
  });

  it('lets a request go on that error middleware has dealt with', async () => {
    await using app = await start((nest) => {
      nest.use(() => {
        throw new ForbiddenException();
      });
      nest.use(
        (
          _error: Error,
          _request: unknown,
          _response: unknown,
          next: NextFunction,
        ) => {
          next();
        },
      );
    });

    expect((await app.fetch('/cats', post)).status).toBe(201);
  });
});
