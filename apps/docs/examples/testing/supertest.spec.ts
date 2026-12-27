import { Test } from '@nestjs/testing';

import request from 'supertest';

import { BunAdapter } from '@nestjs-bun/platform';
import type { NestBunApplication } from '@nestjs-bun/platform';

import { AppModule } from './app.module.ts';
import { CatsService } from './cats.service.ts';

describe('Cats with supertest', () => {
  let app: NestBunApplication;

  beforeAll(async () => {
    const builder = Test.createTestingModule({ imports: [AppModule] });
    const module = await builder.compile();

    app = module.createNestApplication(new BunAdapter());
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  // #region request
  it('adds a cat', async () => {
    const server = request(app.getHttpServer());
    const response = await server.post('/cats').send({ name: 'Mia' });

    expect(response.status).toBe(201);
    expect(response.body).toEqual({ id: 1, name: 'Mia' });
  });
  // #endregion

  it('takes a service of the test', async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CatsService)
      .useValue({ add: (name: string) => ({ id: 7, name }) })
      .compile();
    const other = module.createNestApplication(new BunAdapter());

    await other.init();

    const payload = { name: 'Mia' };
    const response = await other.inject({
      method: 'POST',
      url: '/cats',
      payload,
    });

    expect(response.json()).toEqual({ id: 7, name: 'Mia' });
    await other.close();
  });
});
