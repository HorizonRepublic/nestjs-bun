import type { INestApplication, Type } from '@nestjs/common';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '../adapters/bun.adapter.ts';

/** A Nest application on BunAdapter with the given controllers, initialised but not listening. */
export const givenApp = async (...controllers: Type[]): Promise<INestApplication> => {
  @Module({ controllers })
  class TestModule {}

  const app = await NestFactory.create(TestModule, new BunAdapter(), { logger: false });

  await app.init();

  return app;
};
