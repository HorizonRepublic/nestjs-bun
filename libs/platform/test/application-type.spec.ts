import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '../src/index.ts';
import type { NestBunApplication } from '../src/index.ts';

@Module({})
class EmptyModule {}

describe('The type of an application', () => {
  it('is that of the adapter, without naming it', async () => {
    // Given
    const app = await NestFactory.create(EmptyModule, new BunAdapter(), { logger: false });

    // When: the type checker refuses both lines for an application of another platform
    const sut: NestBunApplication = app;

    app.useBodyParser('text');

    // Then
    expect(sut.getHttpAdapter()).toBeInstanceOf(BunAdapter);
    await app.close();
  });
});
