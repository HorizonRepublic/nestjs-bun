import { HttpStatus } from '@nestjs/common';

import { benchCases } from '../../ecosystem/bench-cases.ts';
import { BenchCredentials } from '../../ecosystem/bench-credentials.ts';
import { LabContent } from '../content/lab-content.ts';
import type { HttpScenario, LabExpectation, LabRequest } from '../types/scenario.ts';
import { UploadForm } from './upload-form.ts';

/** What most scenarios share, so that each says only what is its own. */
type ScenarioDraft = Pick<HttpScenario, 'name' | 'about' | 'app' | 'request' | 'expected'> &
  Partial<HttpScenario>;

/** Requests over HTTP, from bare text to whole stacks of packages. */
export abstract class HttpScenarios {
  private static readonly json = 'application/json';
  private static readonly bytes = 'application/octet-stream';
  private static readonly cookie = BenchCredentials.createSessionCookie();
  private static readonly origin = 'https://app.example.com';

  /** Far below what a slow core can do, so the latency is not that of a queue. */
  private static readonly usualRate = 1000;
  private static readonly lowRate = 200;

  /** Fewer connections where one answer is a megabyte. */
  private static readonly heavyConnections = 16;

  public static readonly greeting: Pick<HttpScenario, 'request' | 'expected'> = {
    request: HttpScenarios.get('/json'),
    expected: HttpScenarios.expectJson(LabContent.greeting),
  };

  private static readonly item: Pick<HttpScenario, 'request' | 'expected'> = {
    request: HttpScenarios.post('/items', LabContent.item),
    expected: HttpScenarios.expectJson(LabContent.item, HttpStatus.CREATED),
  };

  private static readonly basics: readonly HttpScenario[] = HttpScenarios.complete('basics', [
    {
      name: 'text',
      about: 'GET, a short text',
      app: 'core',
      request: HttpScenarios.get('/text'),
      expected: {
        status: HttpStatus.OK,
        headers: { 'content-type': 'text/plain' },
        body: LabContent.text,
      },
      rate: HttpScenarios.usualRate,
      isForExecutables: true,
    },
    {
      name: 'text-pipelined',
      about: 'GET, a short text, 16 requests at once on each connection',
      app: 'core',
      request: HttpScenarios.get('/text'),
      expected: { status: HttpStatus.OK, headers: {}, body: LabContent.text },
      pipelining: 16,
    },
    {
      name: 'json-small',
      about: 'GET, an object with one field',
      app: 'core',
      ...HttpScenarios.greeting,
      rate: HttpScenarios.usualRate,
      isForExecutables: true,
    },
    {
      name: 'json-10kb',
      about: 'GET, a list of about 10 KB',
      app: 'core',
      request: HttpScenarios.get('/list'),
      expected: HttpScenarios.expectJson(LabContent.buildList()),
      rate: HttpScenarios.usualRate,
    },
    {
      name: 'params-query',
      about: 'GET with a parameter in the path and one in the query',
      app: 'core',
      request: HttpScenarios.get('/users/42?q=abc'),
      expected: HttpScenarios.expectJson({ id: '42', q: 'abc' }),
      rate: HttpScenarios.usualRate,
    },
    {
      name: 'not-found',
      about: 'GET, a path without a route, which returns a 404',
      app: 'core',
      request: HttpScenarios.get('/missing'),
      expected: HttpScenarios.expectJson(
        { message: 'Cannot GET /missing', error: 'Not Found', statusCode: HttpStatus.NOT_FOUND },
        HttpStatus.NOT_FOUND,
      ),
    },
    {
      name: 'routes-200',
      about: 'GET with a parameter, the last of 200 routes in 200 controllers',
      app: 'routes',
      request: HttpScenarios.get(`/${LabContent.buildRoutePath(LabContent.routeCount - 1)}/7`),
      expected: HttpScenarios.expectJson({ entry: LabContent.routeCount - 1, id: '7' }),
    },
  ]);

  private static readonly largeBody = LabContent.buildLargeBody();

  private static readonly bodies: readonly HttpScenario[] = HttpScenarios.complete('bodies', [
    {
      name: 'post-small',
      about: 'POST, a small JSON object that is sent back',
      app: 'core',
      request: HttpScenarios.post('/echo', LabContent.item),
      expected: HttpScenarios.expectJson(LabContent.item, HttpStatus.CREATED),
      rate: HttpScenarios.usualRate,
      isForExecutables: true,
    },
    {
      name: 'post-100kb',
      about: 'POST, almost 100 KB of JSON that is sent back',
      app: 'core',
      request: HttpScenarios.post('/echo', HttpScenarios.largeBody),
      expected: HttpScenarios.expectJson(HttpScenarios.largeBody, HttpStatus.CREATED),
    },
    {
      name: 'file-1mb',
      about: 'GET, a 1 MB file from disk',
      app: 'content',
      request: HttpScenarios.get('/file'),
      expected: {
        status: HttpStatus.OK,
        headers: {
          'content-type': HttpScenarios.bytes,
          'content-length': String(LabContent.fileSize),
        },
        body: LabContent.buildFile(),
      },
      connections: HttpScenarios.heavyConnections,
    },
    {
      name: 'stream',
      about: 'GET, eight 4 KB chunks, one per turn of the event loop',
      app: 'content',
      request: HttpScenarios.get('/stream'),
      expected: {
        status: HttpStatus.OK,
        headers: { 'content-type': HttpScenarios.bytes, 'transfer-encoding': 'chunked' },
        body: LabContent.streamPart.repeat(LabContent.streamPartCount),
      },
    },
    {
      name: 'upload-1mb',
      about: 'POST, a form with a 1 MB file, kept in memory',
      app: 'upload',
      request: UploadForm.buildRequest('/upload', LabContent.buildFile()),
      expected: HttpScenarios.expectJson(
        { name: UploadForm.fileName, size: LabContent.fileSize },
        HttpStatus.CREATED,
      ),
      connections: HttpScenarios.heavyConnections,
    },
  ]);

  private static readonly firstCats = LabContent.buildList().slice(0, 10);

  private static readonly frameworkParts: readonly HttpScenario[] = HttpScenarios.complete(
    'framework',
    [
      {
        name: 'enhancers',
        about: 'GET through a guard, an interceptor and a pipe',
        app: 'enhancers',
        request: HttpScenarios.get('/enhanced/7', { 'x-key': 'bench' }),
        expected: HttpScenarios.expectJson({ data: { id: 7 } }),
        rate: HttpScenarios.usualRate,
      },
      {
        name: 'class-validator',
        about: 'POST, a small object checked by ValidationPipe',
        app: 'class-validator',
        packages: ['class-validator', 'class-transformer'],
        ...HttpScenarios.item,
        rate: HttpScenarios.usualRate,
      },
      {
        name: 'zod',
        about: 'POST, a small object checked against a Zod schema',
        app: 'zod',
        packages: ['zod'],
        ...HttpScenarios.item,
        rate: HttpScenarios.usualRate,
      },
      {
        name: 'graphql',
        about: 'POST, a query for three fields of ten objects, with Apollo',
        app: 'graphql',
        packages: ['@nestjs/graphql', '@nestjs/apollo', '@apollo/server', 'graphql'],
        request: HttpScenarios.post('/graphql', { query: '{ cats(first: 10) { id name breed } }' }),
        expected: {
          ...HttpScenarios.expectJson(null),
          body: `${JSON.stringify({
            data: {
              cats: HttpScenarios.firstCats.map(({ id, name, breed }) => ({ id, name, breed })),
            },
          })}\n`,
        },
        rate: HttpScenarios.lowRate,
      },
      {
        name: 'sqlite-read',
        about: 'GET, one of 10,000 rows from an in-memory SQLite database, by key',
        app: 'sqlite',
        request: HttpScenarios.get('/cats/4242'),
        expected: HttpScenarios.expectJson(LabContent.buildCat(4242)),
        rate: HttpScenarios.usualRate,
      },
    ],
  );

  private static readonly middleware: readonly HttpScenario[] = HttpScenarios.complete(
    'middleware',
    [
      {
        name: 'middleware-1',
        about: 'json-small behind one middleware that only calls next()',
        app: 'noop',
        ...HttpScenarios.greeting,
      },
      {
        name: 'middleware-10',
        about: 'json-small behind ten such middleware',
        app: 'noop-ten',
        ...HttpScenarios.greeting,
      },
      {
        name: 'cors',
        about: 'json-small with enableCors() and an Origin',
        app: 'cors',
        request: HttpScenarios.get('/json', { origin: HttpScenarios.origin }),
        expected: HttpScenarios.expectJson(LabContent.greeting, HttpStatus.OK, {
          'access-control-allow-origin': HttpScenarios.origin,
          'access-control-allow-credentials': 'true',
        }),
      },
      {
        name: 'helmet',
        about: 'json-small behind helmet',
        app: 'helmet',
        packages: ['helmet'],
        request: HttpScenarios.greeting.request,
        expected: HttpScenarios.expectJson(LabContent.greeting, HttpStatus.OK, {
          'x-content-type-options': 'nosniff',
          'x-frame-options': 'SAMEORIGIN',
        }),
      },
      {
        name: 'cookie-parser',
        about: 'GET, two cookies returned as JSON',
        app: 'cookie-parser',
        packages: ['cookie-parser'],
        request: HttpScenarios.get('/cookies', { cookie: 'first=1; second=2' }),
        expected: HttpScenarios.expectJson({ first: '1', second: '2' }),
      },
      {
        name: 'compression',
        about: 'GET, a 2 KB list compressed with gzip',
        app: 'compression',
        packages: ['compression'],
        request: HttpScenarios.get('/cats', { 'accept-encoding': 'gzip' }),
        expected: HttpScenarios.expectJson(
          Array.from({ length: 50 }, (_, id) => ({ id, name: `cat ${id}`, breed: 'Maine Coon' })),
          HttpStatus.OK,
          { 'content-encoding': 'gzip' },
        ),
      },
      {
        name: 'express-session',
        about: 'json-small behind an existing in-memory session',
        app: 'express-session',
        packages: ['express-session'],
        request: HttpScenarios.get('/json', { cookie: HttpScenarios.cookie }),
        expected: HttpScenarios.greeting.expected,
      },
      {
        name: 'middleware-stack',
        about: 'json-10kb behind helmet, CORS, compression, cookie-parser and express-session',
        app: 'stack',
        packages: ['helmet', 'compression', 'cookie-parser', 'express-session'],
        request: HttpScenarios.get('/list', {
          'accept-encoding': 'gzip',
          cookie: HttpScenarios.cookie,
          origin: HttpScenarios.origin,
        }),
        expected: HttpScenarios.expectJson(LabContent.buildList(), HttpStatus.OK, {
          'content-encoding': 'gzip',
          'x-content-type-options': 'nosniff',
          'access-control-allow-origin': HttpScenarios.origin,
        }),
        rate: HttpScenarios.lowRate,
      },
    ],
  );

  private static readonly packages: readonly HttpScenario[] = HttpScenarios.complete('packages', [
    {
      name: 'passport-jwt',
      about: 'GET, the user from a signed token, through Passport',
      app: 'passport-jwt',
      packages: ['@nestjs/passport', 'passport', 'passport-jwt'],
      request: HttpScenarios.get('/profile', benchCases['passport-jwt']?.route.headers),
      expected: HttpScenarios.expectJson({ name: 'ann' }),
    },
    {
      name: 'throttler',
      about: 'json-small behind ThrottlerGuard, which counts 10,000 clients',
      app: 'throttler',
      packages: ['@nestjs/throttler'],
      ...HttpScenarios.greeting,
    },
    {
      name: 'nestjs-cls',
      about: 'json-small inside a context that holds an id',
      app: 'nestjs-cls',
      packages: ['nestjs-cls'],
      ...HttpScenarios.greeting,
    },
    {
      name: 'nestjs-pino',
      about: 'json-small with one log line per request, which is discarded',
      app: 'nestjs-pino',
      packages: ['nestjs-pino', 'pino', 'pino-http'],
      ...HttpScenarios.greeting,
    },
    {
      name: 'sentry',
      about: 'json-small with Sentry, tracing a tenth of the requests and sending nothing',
      app: 'sentry',
      packages: ['@sentry/nestjs', '@sentry/bun', '@sentry/node'],
      ...HttpScenarios.greeting,
    },
  ]);

  public static readonly all: readonly HttpScenario[] = [
    ...HttpScenarios.basics,
    ...HttpScenarios.bodies,
    ...HttpScenarios.frameworkParts,
    ...HttpScenarios.middleware,
    ...HttpScenarios.packages,
  ];

  private static complete(group: string, drafts: readonly ScenarioDraft[]): HttpScenario[] {
    return drafts.map((draft) => ({
      connections: 64,
      pipelining: 1,
      packages: [],
      ...draft,
      group,
      kind: 'http',
    }));
  }

  private static get(path: string, headers: LabRequest['headers'] = {}): LabRequest {
    return { method: 'GET', path, headers };
  }

  private static post(path: string, body: object): LabRequest {
    return {
      method: 'POST',
      path,
      headers: { 'content-type': HttpScenarios.json },
      body: JSON.stringify(body),
    };
  }

  private static expectJson(
    body: unknown,
    status: number = HttpStatus.OK,
    headers: LabExpectation['headers'] = {},
  ): LabExpectation {
    return {
      status,
      headers: { 'content-type': HttpScenarios.json, ...headers },
      body: JSON.stringify(body),
    };
  }
}
