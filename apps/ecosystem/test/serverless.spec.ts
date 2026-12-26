import {
  Body,
  Controller,
  Get,
  Header,
  HttpStatus,
  Module,
  Param,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { configure } from '@codegenie/serverless-express';
import serverlessHttp from 'serverless-http';

import { BunAdapter } from '@nestjs-bun/platform';

import { TestApp } from './testing/test-app.ts';

type Listener = (request: object, response: object) => void;
type Handler = (event: object) => Promise<unknown>;
type Invoke = (httpMethod: string, path: string, body?: string) => Promise<LambdaAnswer>;

interface LambdaAnswer {
  readonly statusCode: number;
  readonly body: string;
  readonly isBase64Encoded: boolean;
  readonly headers?: Record<string, string>;
  readonly multiValueHeaders?: Record<string, string[]>;
}

interface CookieResponse {
  setHeader(name: string, value: string[]): unknown;
}

const image = Uint8Array.from({ length: 256 }, (_, index) => index);
const imageType = 'image/png';

@Controller()
class ItemsController {
  @Get('items/:id')
  public find(@Param('id') id: string, @Query('page') page: string): object {
    return { id, page };
  }

  @Post('items')
  public add(@Body() body: object): object {
    return { body };
  }

  @Get('image')
  @Header('Content-Type', imageType)
  public draw(): Uint8Array {
    return image;
  }

  @Get('cookies')
  public bake(@Res({ passthrough: true }) response: CookieResponse): string {
    response.setHeader('Set-Cookie', ['a=1', 'b=2']);

    return 'baked';
  }
}

@Module({ controllers: [ItemsController] })
class ItemsModule {}

const wrappers: readonly [string, (listener: Listener) => Handler][] = [
  [
    'serverless-http',
    (listener): Handler => {
      const handler = serverlessHttp(listener, { binary: [imageType] });

      return (event) => handler(event, {});
    },
  ],
  [
    '@codegenie/serverless-express',
    (listener): Handler => {
      const handler = configure({
        app: listener,
        binarySettings: { contentTypes: [imageType] },
      });

      return async (event) => handler(event, Object({}), () => undefined);
    },
  ],
];

// As the API Gateway of AWS sends it
const buildEvent = (httpMethod: string, path: string, body: string | null = null): object => {
  const type = 'application/json';

  return {
    resource: '/{proxy+}',
    path,
    httpMethod,
    headers: { host: 'some.host', 'content-type': type },
    multiValueHeaders: { host: ['some.host'], 'content-type': [type] },
    queryStringParameters: { page: '2' },
    multiValueQueryStringParameters: { page: ['2'] },
    pathParameters: null,
    stageVariables: null,
    requestContext: { stage: 'test', identity: {} },
    body,
    isBase64Encoded: false,
  };
};

const cases = wrappers.flatMap(([wrapper, wrap]) =>
  TestApp.adapters.map(([adapter, createAdapter]) => ({ wrapper, wrap, adapter, createAdapter })),
);

const createInvoke = (app: INestApplication, wrap: (listener: Listener) => Handler): Invoke => {
  const handler = wrap(app.getHttpAdapter().getInstance());

  return async (...request) => Object(await handler(buildEvent(...request)));
};

describe.each(cases)('$wrapper on $adapter', ({ wrap, createAdapter }) => {
  let app: INestApplication;
  let invoke: Invoke;

  beforeAll(async () => {
    app = await NestFactory.create(ItemsModule, createAdapter(), { logger: false });
    await app.init();
    invoke = createInvoke(app, wrap);
  });

  afterAll(async () => {
    await app.close();
  });

  it('answers one call after another', async () => {
    // When
    const answers = [
      await invoke('GET', '/items/1'),
      await invoke('GET', '/unknown'),
      await invoke('GET', '/items/2'),
    ];

    // Then
    expect(answers.map(({ statusCode }) => statusCode)).toEqual([
      HttpStatus.OK,
      HttpStatus.NOT_FOUND,
      HttpStatus.OK,
    ]);

    expect(answers[2]?.body).toBe('{"id":"2","page":"2"}');
  });

  it('answers calls that run at once', async () => {
    // Given
    const ids = Array.from({ length: 20 }, (_, index) => String(index));

    // When
    const answers = await Promise.all(ids.map((id) => invoke('GET', `/items/${id}`)));

    // Then
    expect(answers.map(({ body }) => JSON.parse(body))).toEqual(
      ids.map((id) => ({ id, page: '2' })),
    );
  });

  it('gives the bytes of a binary answer', async () => {
    // When
    const { body, isBase64Encoded } = await invoke('GET', '/image');

    // Then
    expect(isBase64Encoded).toBe(true);
    expect(Uint8Array.fromBase64(body)).toEqual(image);
  });

  it('keeps every cookie', async () => {
    // When
    const { headers, multiValueHeaders } = await invoke('GET', '/cookies');

    // Then
    expect((multiValueHeaders ?? headers)?.['set-cookie']).toEqual(['a=1', 'b=2']);
  });
});

// NodeAdapter gives the handler the bytes that the wrapper has set
describe.each(wrappers)('%s on BunAdapter alone', (_name, wrap) => {
  it('gives the handler a parsed body', async () => {
    // Given
    const app = await NestFactory.create(ItemsModule, new BunAdapter(), { logger: false });

    await app.init();

    // When
    const { statusCode, body } = await createInvoke(app, wrap)('POST', '/items', '{"name":"tea"}');

    await app.close();

    // Then
    expect(statusCode).toBe(HttpStatus.CREATED);
    expect(JSON.parse(body)).toEqual({ body: { name: 'tea' } });
  });
});
