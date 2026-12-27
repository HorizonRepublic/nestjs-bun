import { Test } from '@nestjs/testing';

import { BunAdapter } from '@nestjs-bun/platform';
import type { NestBunApplication } from '@nestjs-bun/platform';

import { AppModule } from './app.module.ts';

describe('Cats', () => {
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

  it('adds a cat', async () => {
    const payload = { name: 'Tom' };
    const response = await app.inject({ method: 'POST', url: '/cats', payload });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toEqual({ id: 1, name: 'Tom' });
  });
});
