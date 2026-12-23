import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import type { NestBunApplication } from '../src/index.ts';
import { BunAdapter } from '../src/index.ts';
import type { BunAdapterOptions } from '../src/index.ts';

@Module({})
class EmptyModule {}

describe('Options of BunAdapter', () => {
  let app: NestBunApplication;

  const start = async (options?: BunAdapterOptions): Promise<void> => {
    const adapter = new BunAdapter(options);

    app = await NestFactory.create<NestBunApplication>(EmptyModule, adapter, { logger: false });

    adapter.get('/{*path}', (request, response) => {
      response.send(request.query);
    });

    await app.init();
  };

  afterEach(async () => {
    await app.close();
  });

  it.each([
    [32, 200],
    [33, 404],
  ])('answers a path of %i segments with %i by default', async (count, status) => {
    // Given
    await start();

    // When / Then
    expect((await app.inject('/a'.repeat(count))).statusCode).toBe(status);
  });

  it('shows a querystringParser nothing of the adapter', async () => {
    // Given
    const seen: unknown[] = [];

    await start({
      querystringParser(this: unknown, query) {
        seen.push(this);

        return { query };
      },
    });

    // When
    const { body } = await app.inject('/a?b=1');

    // Then
    expect(JSON.parse(body)).toEqual({ query: 'b=1' });
    expect(seen).toEqual([undefined]);
  });
});
