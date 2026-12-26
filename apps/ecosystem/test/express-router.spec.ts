import { Catch, Controller, Get, HttpStatus, Module, Param, Post } from '@nestjs/common';
import type { ArgumentsHost, ExceptionFilter, INestApplication } from '@nestjs/common';

// oxlint-disable-next-line no-restricted-imports -- applications mount its routers on ours
import express from 'express';

import { TestApp } from './testing/test-app.ts';

interface JsonResponse {
  status(code: number): JsonResponse;
  json(body: object): unknown;
}

@Catch(RangeError)
class RangeFilter implements ExceptionFilter {
  public catch({ message }: RangeError, host: ArgumentsHost): void {
    host
      .switchToHttp()
      .getResponse<JsonResponse>()
      .status(HttpStatus.UNPROCESSABLE_ENTITY)
      .json({ message });
  }
}

@Controller('cats')
class CatsController {
  @Get(':id')
  public find(@Param('id') id: string): object {
    return { nest: id };
  }

  @Post()
  public add(): object {
    return { nest: 'added' };
  }
}

@Module({ controllers: [CatsController] })
class CatsModule {}

const createRouter = (): express.Router => {
  const router = express.Router();

  router.get('/legacy/:name', ({ params, query, baseUrl, originalUrl }, response) => {
    response.status(HttpStatus.ACCEPTED).json({ params, query, baseUrl, originalUrl });
  });

  router.post('/legacy', express.json(), ({ body }, response) => {
    response.set('x-legacy', 'yes').send({ body });
  });

  router.get('/broken', () => {
    throw new RangeError('out of range');
  });

  return router;
};

describe.each(TestApp.adapters)('A mounted router of Express on %s', (_name, createAdapter) => {
  let app: INestApplication;
  let origin: string;

  beforeAll(async () => {
    app = await TestApp.start(CatsModule, createAdapter(), (created) => {
      created.useGlobalFilters(new RangeFilter());
      created.use('/cats', createRouter());
    });

    origin = await app.getUrl();
  });

  afterAll(async () => {
    await app.close();
  });

  it('answers its own paths', async () => {
    // When
    const response = await fetch(`${origin}/cats/legacy/tom%20x?age=3`);

    // Then
    expect(response.status).toBe(HttpStatus.ACCEPTED);

    expect(await response.json()).toEqual({
      params: { name: 'tom x' },
      query: { age: '3' },
      baseUrl: '/cats',
      originalUrl: '/cats/legacy/tom%20x?age=3',
    });
  });

  it('reads a body with a parser of its own', async () => {
    // When
    const response = await TestApp.post(app, '/cats/legacy', { name: 'tom' });

    // Then
    expect(response.headers.get('x-legacy')).toBe('yes');
    expect(await response.json()).toEqual({ body: { name: 'tom' } });
  });

  it('leaves what it does not know to Nest', async () => {
    // When
    const found = await fetch(`${origin}/cats/7`);
    const added = await TestApp.post(app, '/cats', { name: 'tom' });
    const unknown = await fetch(`${origin}/cats/7/kittens`);

    // Then
    expect([await found.json(), await added.json()]).toEqual([{ nest: '7' }, { nest: 'added' }]);
    expect(unknown.status).toBe(HttpStatus.NOT_FOUND);
  });

  it('gives its errors to the filters of Nest', async () => {
    // When
    const response = await fetch(`${origin}/cats/broken`);

    // Then
    expect(response.status).toBe(HttpStatus.UNPROCESSABLE_ENTITY);
    expect(await response.json()).toEqual({ message: 'out of range' });
  });
});
