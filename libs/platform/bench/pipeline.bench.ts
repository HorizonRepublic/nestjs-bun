import assert from 'node:assert/strict';

import type { CallHandler, CanActivate, NestInterceptor } from '@nestjs/common';
import {
  Controller,
  Get,
  Module,
  Param,
  ParseIntPipe,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import type { Observable } from 'rxjs';

import { MicroBench } from '@repo/micro-bench';

import { BunAdapter } from '../src/adapters/bun.adapter.ts';
import { RequestTarget } from '../src/router/request-target.ts';
import { RouteLadder } from '../src/router/route-ladder.ts';
import type { BunServer } from '../src/types/route.ts';
import type { RungParams } from '../src/types/router.ts';

/*
 * Every row adds one stage to a row above it; their difference is the cost of the stage.
 *
 * Why: the rows share one process, so their order alone moves a row by up to 70 ns.
 */

interface User {
  id: string | number;
  q: string;
}

const user: User = { id: 42, q: 'abc' };

class PassGuard implements CanActivate {
  public canActivate(): boolean {
    return true;
  }
}

class PassInterceptor implements NestInterceptor {
  public intercept(_context: unknown, next: CallHandler): Observable<unknown> {
    return next.handle();
  }
}

@Controller()
class PipelineController {
  @Get('plain/:id')
  public plain(): User {
    return user;
  }

  @Get('param/:id')
  public param(@Param('id') id: string): User {
    return { id, q: user.q };
  }

  @Get('query/:id')
  public query(@Param('id') id: string, @Query('q') q: string): User {
    return { id, q };
  }

  @Get('guard/:id')
  @UseGuards(PassGuard)
  public guard(@Param('id') id: string, @Query('q') q: string): User {
    return { id, q };
  }

  @Get('pipe/:id')
  public pipe(@Param('id', ParseIntPipe) id: number, @Query('q') q: string): User {
    return { id, q };
  }

  @Get('interceptor/:id')
  @UseInterceptors(PassInterceptor)
  public interceptor(@Param('id') id: string, @Query('q') q: string): User {
    return { id, q };
  }

  @Get('all/:id')
  @UseGuards(PassGuard)
  @UseInterceptors(PassInterceptor)
  public all(@Param('id', ParseIntPipe) id: number, @Query('q') q: string): User {
    return { id, q };
  }
}

@Module({ controllers: [PipelineController] })
class PipelineModule {}

const nest = new BunAdapter();
const app = await NestFactory.create(PipelineModule, nest, { logger: false });

await app.init();

const ordinary = new BunAdapter({ fastRoutes: false });
const ordinaryApp = await NestFactory.create(PipelineModule, ordinary, { logger: false });

await ordinaryApp.init();

const withMiddleware = new BunAdapter();

const appWithMiddleware = await NestFactory.create(PipelineModule, withMiddleware, {
  logger: false,
});

appWithMiddleware.use((_request: unknown, _response: unknown, next: () => void) => {
  next();
});

await appWithMiddleware.init();

const withMount = new BunAdapter();
const appWithMount = await NestFactory.create(PipelineModule, withMount, { logger: false });

appWithMount.use('/plain', (_request: unknown, _response: unknown, next: () => void) => {
  next();
});

await appWithMount.init();

const withCors = new BunAdapter();
const appWithCors = await NestFactory.create(PipelineModule, withCors, { logger: false });

appWithCors.enableCors({ origin: ['https://site.test'], credentials: true });
await appWithCors.init();

const bare = new BunAdapter();

bare.initHttpServer({});

bare.get('/bare/:id', (_request, response) => {
  bare.reply(response, user, 200);
});

const rung = RouteLadder.listRungs(2).find(({ path }) => path === '/:p1/:p2') ?? null;

// Requests go straight to the adapter; the server is only what its handlers take as an argument
const server: BunServer = Bun.serve<unknown>({ port: 0, fetch: () => new Response() });

await server.stop();

const init = {
  headers: {
    accept: 'application/json',
    'user-agent': 'bench',
    host: 'localhost:3000',
    origin: 'https://site.test',
  },
};

const ids = ['42', '7', '1001', '512', '9', '64', '300', '18'];
const mask = ids.length - 1;
let round = 0;

// A new Request per call, as Bun.serve makes one; the segments are what the rung would get
const buildInputs = (route: string): (() => { request: Request; params: RungParams }) => {
  const inputs = ids.map((id) => ({
    url: `http://localhost:3000/${route}/${id}?q=abc`,
    params: { p1: route, p2: id },
  }));

  const first = inputs[0] ?? { url: '', params: {} };

  return () => {
    round = (round + 1) & mask;

    const { url, params } = inputs[round] ?? first;

    return { request: new Request(url, init), params };
  };
};

const addRequest = async (name: string, adapter: BunAdapter, route: string): Promise<void> => {
  const nextInput = buildInputs(route);

  const send = (): Promise<Response | undefined> => {
    const { request, params } = nextInput();

    return adapter['handleTable'](request, server, rung, params);
  };

  const response = await send();

  // A 404 or a 500 would be measured just as quietly
  assert.ok(response?.ok, `${route} answered ${response?.status}`);

  MicroBench.add(name, send);
};

const nextBare = buildInputs('bare');

MicroBench.add('await alone', () => Promise.resolve());

MicroBench.add('await + new Request (stands in for Bun)', () =>
  Promise.resolve(nextBare().request),
);

MicroBench.add('await + new Request + route lookup', () => {
  const { request, params } = nextBare();

  return Promise.resolve(
    bare['router'].lookUp(request, RequestTarget.parse(request.url), rung, params),
  );
});

await addRequest('adapter without Nest: lookup, wrappers, JSON reply', bare, 'bare');
await addRequest('Nest: empty route', nest, 'plain');
await addRequest('Nest: empty route + app.use()', withMiddleware, 'plain');
await addRequest('Nest: empty route + app.use(path)', withMount, 'plain');
await addRequest('Nest: empty route + enableCors()', withCors, 'plain');
await addRequest('Nest: @Param', nest, 'param');
await addRequest('Nest: @Param + app.use(path of another route)', withMount, 'param');
await addRequest('Nest: @Param + @Query', nest, 'query');
await addRequest('Nest: @Param + @Query + guard', nest, 'guard');
await addRequest('Nest: @Param + @Query + pipe', nest, 'pipe');
await addRequest('Nest: @Param + @Query + interceptor', nest, 'interceptor');
await addRequest('Nest: @Param + @Query + all three', nest, 'all');
await addRequest('Nest: @Param + @Query + guard, without fastRoutes', ordinary, 'guard');
await addRequest('Nest: @Param + @Query + pipe, without fastRoutes', ordinary, 'pipe');
await addRequest('Nest: @Param + @Query + all three, without fastRoutes', ordinary, 'all');

await MicroBench.emit();
